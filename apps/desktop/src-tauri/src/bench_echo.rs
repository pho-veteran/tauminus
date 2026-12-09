// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Observe the quiet channel at Tauri's dispatch boundary without consuming any message.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::ipc::{CallbackFn, InvokeBody, InvokeMessage};
use tauri::{Builder, Manager, Runtime};

struct Trace {
    channel: AtomicU64,
    quiet_session: AtomicU64,
    sequence: AtomicU64,
    input_index: AtomicU64,
}

pub(crate) fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    if std::env::var_os("TAUMINUS_BENCH_OUT").is_none() {
        return builder;
    }
    let builder = if std::env::var_os("TAUMINUS_BENCH_PANE_OWNERSHIP").as_deref()
        == Some(std::ffi::OsStr::new("1"))
    {
        wry::bench_terminal_ownership::enable(tauminus_pty::bench_probe::elapsed_ms);
        builder.append_invoke_initialization_script("window.tauminusBenchPaneOwnership = true;")
    } else {
        builder
    };
    let trace = Arc::new(Trace {
        channel: AtomicU64::new(u64::MAX),
        quiet_session: AtomicU64::new(u64::MAX),
        sequence: AtomicU64::new(0),
        input_index: AtomicU64::new(0),
    });
    builder.manage(Arc::clone(&trace)).channel_interceptor(
        move |view, CallbackFn(channel), index, _| {
            if trace.channel.load(Ordering::Relaxed) == u64::from(channel) && view.label() == "main"
            {
                let native_ms = tauminus_pty::bench_probe::elapsed_ms();
                tracing::debug!(channel, index, native_ms, "bench echo dispatch");
            }
            false
        },
    )
}

pub(crate) fn calibrate<R: Runtime>(message: &InvokeMessage<R>) {
    let command = message.command();
    if command != "session_write"
        && (command != "session_acknowledge"
            || !(message.headers().contains_key("x-tauminus-bench-output")
                || message.headers().contains_key("x-tauminus-bench-pane-work")))
    {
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

    if command == "session_acknowledge"
        && message.headers().contains_key("x-tauminus-bench-pane-work")
    {
        if id == trace.quiet_session.load(Ordering::Relaxed)
            && let Some(sequence) = payload.get("sequence").and_then(serde_json::Value::as_u64)
            && let Some(records) = payload.get("records")
            && records.as_array().is_some_and(|p| p.len() <= 6)
        {
            tracing::debug!(sequence, records = %records, "bench pane ownership");
        }
        return;
    }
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
    tracing::debug!(channel, sequence, native_ms, "bench echo calibration");
    wry::bench_terminal_ownership::select(channel);
    for mark in wry::bench_terminal_ownership::take() {
        tracing::debug!(
            channel = mark.channel,
            index = mark.index,
            before_ms = mark.before,
            after_ms = mark.after,
            "bench quiet WK evaluate"
        );
    }
}
