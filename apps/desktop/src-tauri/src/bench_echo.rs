// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Observe the quiet channel at Tauri's dispatch boundary without consuming any message.

use std::cell::Cell;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::ipc::{CallbackFn, InvokeBody, InvokeMessage, InvokeResponseBody};
use tauri::{Builder, Manager, Runtime};

// Counts terminal output packets sent to the webview. Sampling happens at existing calibration points.
static SENDS: AtomicU64 = AtomicU64::new(0);
static BYTES: AtomicU64 = AtomicU64::new(0);
static FULL_SENDS: AtomicU64 = AtomicU64::new(0);
static SMALL_SENDS: AtomicU64 = AtomicU64::new(0);

pub(crate) fn sent(bytes: usize) {
    SENDS.fetch_add(1, Ordering::Relaxed);
    BYTES.fetch_add(bytes as u64, Ordering::Relaxed);
    if bytes >= 64 * 1024 {
        FULL_SENDS.fetch_add(1, Ordering::Relaxed);
    } else if bytes < 1024 {
        SMALL_SENDS.fetch_add(1, Ordering::Relaxed);
    }
}

thread_local! {
    // Channel::send invokes the interceptor synchronously on the sender. The
    // same sender posts the upper marker immediately after the send returns.
    static AFTER_ECHO: Cell<Option<Box<dyn FnOnce()>>> = const { Cell::new(None) };
}

pub(crate) fn after_echo_send() {
    if let Some(finish) = AFTER_ECHO.take() {
        finish();
    }
}

fn synthetic_echo(body: &InvokeResponseBody, sequence: u64) -> bool {
    sequence % 2 == 1
        && matches!(body, InvokeResponseBody::Raw(bytes)
        if bytes.len() < 1024 && bytes.iter().any(|b| matches!(b, b'X' | b'Y')))
}

fn bracket_ui<R: Runtime>(view: &tauri::Webview<R>, channel: u32, index: usize) {
    let lower = Arc::new(AtomicU64::new(f64::NAN.to_bits()));
    let mark = Arc::clone(&lower);
    if view
        .run_on_main_thread(move || {
            mark.store(
                tauminus_pty::bench_probe::elapsed_ms().to_bits(),
                Ordering::Release,
            );
        })
        .is_err()
    {
        return;
    }
    let owned = view.clone();
    AFTER_ECHO.set(Some(Box::new(move || {
        let _ = owned.run_on_main_thread(move || {
            let upper_ms = tauminus_pty::bench_probe::elapsed_ms();
            let lower_ms = f64::from_bits(lower.load(Ordering::Acquire));
            tracing::debug!(channel, index, lower_ms, upper_ms, "bench echo UI bracket");
        });
    })));
}

struct Trace {
    channel: AtomicU64,
    quiet_session: AtomicU64,
    sequence: AtomicU64,
    input_index: AtomicU64,
    ack_calls: AtomicU64,
    ack_bytes: AtomicU64,
    lane_bytes: [AtomicU64; 4],
}

pub(crate) fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    if std::env::var_os("TAUMINUS_BENCH_OUT").is_none() {
        return builder;
    }
    let boundaries = std::env::var_os("TAUMINUS_BENCH_UI_BOUNDARIES").as_deref()
        == Some(std::ffi::OsStr::new("1"));
    let builder = if boundaries {
        builder
            .append_invoke_initialization_script(";window.__TAUMINUS_BENCH_UI_BOUNDARIES__ = true;")
    } else {
        builder
    };
    let trace = Arc::new(Trace {
        channel: AtomicU64::new(u64::MAX),
        quiet_session: AtomicU64::new(u64::MAX),
        sequence: AtomicU64::new(0),
        input_index: AtomicU64::new(0),
        ack_calls: AtomicU64::new(0),
        ack_bytes: AtomicU64::new(0),
        lane_bytes: Default::default(),
    });
    builder.manage(Arc::clone(&trace)).channel_interceptor(
        move |view, CallbackFn(channel), index, body| {
            if trace.channel.load(Ordering::Relaxed) == u64::from(channel) && view.label() == "main"
            {
                let native_ms = tauminus_pty::bench_probe::elapsed_ms();
                tracing::debug!(channel, index, native_ms, "bench echo dispatch");
                if boundaries && synthetic_echo(body, trace.sequence.load(Ordering::Relaxed)) {
                    bracket_ui(view, channel, index);
                }
            }
            false
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_short_synthetic_echoes_in_the_measured_window_are_bracketed() {
        assert!(synthetic_echo(&InvokeResponseBody::Raw(b"\rX".to_vec()), 1));
        assert!(synthetic_echo(&InvokeResponseBody::Raw(vec![b'Y']), 9));
        assert!(!synthetic_echo(&InvokeResponseBody::Raw(vec![b'X']), 2));
        assert!(!synthetic_echo(
            &InvokeResponseBody::Raw(vec![b'X'; 1024]),
            1
        ));
        assert!(!synthetic_echo(
            &InvokeResponseBody::Raw(b"quiet".to_vec()),
            1
        ));
        assert!(!synthetic_echo(&InvokeResponseBody::Json("X".into()), 1));
    }
}

pub(crate) fn calibrate<R: Runtime>(message: &InvokeMessage<R>) {
    let command = message.command();
    if command != "session_acknowledge" && command != "session_write" {
        return;
    }
    let view = message.webview_ref();
    if view.label() != "main" {
        return;
    }
    let Some(trace) = view.try_state::<Arc<Trace>>() else {
        return;
    };
    let InvokeBody::Json(payload) = message.payload() else {
        return;
    };
    let Some(id) = payload.get("id").and_then(serde_json::Value::as_u64) else {
        return;
    };

    if command == "session_write" {
        if id == trace.quiet_session.load(Ordering::Relaxed)
            && let Some(key @ ("X" | "Y")) = payload.get("data").and_then(serde_json::Value::as_str)
        {
            let sequence = trace.sequence.load(Ordering::Relaxed);
            let index = trace.input_index.fetch_add(1, Ordering::Relaxed);
            let native_ms = tauminus_pty::bench_probe::elapsed_ms();
            tauminus_pty::bench_probe::begin(sequence, index, key.as_bytes()[0]);
            tracing::debug!(sequence, index, native_ms, "bench quiet input entered");
        }
        return;
    }
    let Some(bytes) = payload.get("bytes").and_then(serde_json::Value::as_u64) else {
        return;
    };
    if bytes != 0 {
        trace.ack_calls.fetch_add(1, Ordering::Relaxed);
        trace.ack_bytes.fetch_add(bytes, Ordering::Relaxed);
        if let Some(lane) = id
            .checked_sub(1)
            .and_then(|i| usize::try_from(i).ok())
            .and_then(|i| trace.lane_bytes.get(i))
        {
            lane.fetch_add(bytes, Ordering::Relaxed);
        }
        return;
    }
    let Some((channel, sequence)) = message
        .headers()
        .get("x-tauminus-bench-output")
        .and_then(|header| header.to_str().ok())
        .and_then(|value| value.split_once('/'))
        .and_then(|(id, seq)| Some((id.parse::<u32>().ok()?, seq.parse::<u32>().ok()?)))
    else {
        return;
    };
    trace.channel.store(u64::from(channel), Ordering::Relaxed);
    trace.quiet_session.store(id, Ordering::Relaxed);
    trace.sequence.store(u64::from(sequence), Ordering::Relaxed);
    trace.input_index.store(0, Ordering::Relaxed);
    let native_ms = tauminus_pty::bench_probe::elapsed_ms();
    let ack_calls = trace.ack_calls.load(Ordering::Relaxed);
    let ack_bytes = trace.ack_bytes.load(Ordering::Relaxed);
    let lane_bytes = trace
        .lane_bytes
        .each_ref()
        .map(|v| v.load(Ordering::Relaxed));
    tracing::debug!(
        channel,
        sequence,
        native_ms,
        ack_calls,
        ack_bytes,
        ?lane_bytes,
        output_sends = SENDS.load(Ordering::Relaxed),
        output_bytes = BYTES.load(Ordering::Relaxed),
        full_sends = FULL_SENDS.load(Ordering::Relaxed),
        small_sends = SMALL_SENDS.load(Ordering::Relaxed),
        "bench echo calibration"
    );
}
