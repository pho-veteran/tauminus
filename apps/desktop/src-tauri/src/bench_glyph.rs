// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//! Fork-only WebView2 capture. The renderer can announce two phases; it cannot supply CDP methods,
//! arguments, output paths or a network endpoint.

use std::{
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tauri::WebviewWindow;
use tokio::sync::oneshot;
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
    DocumentTitleChangedEventHandler, take_pwstr,
};
use windows_core::{HSTRING, PWSTR};

const CATEGORIES: &str = "-*,blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,disabled-by-default-devtools.timeline.invalidationTracking,toplevel,benchmark,cc,gpu,viz";

#[expect(
    unsafe_code,
    reason = "WebView2 exposes title changes through a UI-thread COM event"
)]
pub(super) fn install(window: WebviewWindow, out: PathBuf) {
    let (ready_tx, ready) = oneshot::channel();
    let (done_tx, complete) = oneshot::channel();
    let (start, started) = oneshot::channel();
    let installed = window.with_webview(move |native| {
        let (mut ready, mut complete) = (Some(ready_tx), Some(done_tx));
        let handler = DocumentTitleChangedEventHandler::create(Box::new(move |core, _| {
            if let Some(core) = core {
                let mut title = PWSTR::null();
                // SAFETY: the live UI-thread event source initializes this out pointer; take_pwstr releases its COM allocation.
                unsafe {
                    core.DocumentTitle(&mut title)?;
                }
                let send = match take_pwstr(title).as_str() {
                    "native224-ready" => ready.take(),
                    "native224-complete" => complete.take(),
                    _ => None,
                };
                if let Some(send) = send {
                    let _ = send.send(());
                }
            }
            Ok(())
        }));
        // SAFETY: the controller is live on its UI thread and WebView2 retains the COM handler.
        let result = unsafe {
            native
                .controller()
                .CoreWebView2()
                .and_then(|c| c.add_DocumentTitleChanged(&handler, &mut 0))
        };
        let _ = start.send(result);
    });
    tauri::async_runtime::spawn(async move {
        let result = async {
            installed?;
            started.await??;
            std::fs::write(
                out.join("native-editor-stage.txt"),
                "waiting for the post-gate renderer",
            )?;
            ready.await?;
            std::fs::write(
                out.join("native-editor-stage.txt"),
                format!("ready {}", window.url()?.origin().ascii_serialization()),
            )?;
            ensure!(
                window.url()?.host_str() == Some("tauri.localhost"),
                "expected the main app origin"
            );
            capture(&window, &out, complete).await
        }
        .await;
        if let Err(error) = result {
            let _ = std::fs::write(out.join("native-editor-error.txt"), format!("{error:#}"));
        }
    });
}

#[expect(
    unsafe_code,
    reason = "WebView2 exposes DevTools methods through its UI-thread COM controller"
)]
async fn call(window: &WebviewWindow, name: &'static str, args: Value) -> Result<Value> {
    let (start, started) = oneshot::channel();
    let (send, recv) = oneshot::channel();
    window.with_webview(move |native| {
        let handler =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, data| {
                let _ = send.send(status.map(|()| data));
                Ok(())
            }));
        // SAFETY: WebView2 owns the controller on this UI thread, copies both strings, and retains the COM handler.
        let result = unsafe {
            native.controller().CoreWebView2().and_then(|core| {
                core.CallDevToolsProtocolMethod(
                    &HSTRING::from(name),
                    &HSTRING::from(args.to_string()),
                    &handler,
                )
            })
        };
        let _ = start.send(result);
    })?;
    started.await??;
    let raw = tokio::time::timeout(Duration::from_secs(15), recv).await???;
    serde_json::from_str(&raw).with_context(|| format!("WebView2 {name} response"))
}

#[expect(
    unsafe_code,
    reason = "WebView2 reports tracingComplete through a UI-thread COM event"
)]
async fn listen_end(window: &WebviewWindow) -> Result<oneshot::Receiver<String>> {
    let (start, started) = oneshot::channel();
    let (send, recv) = oneshot::channel();
    window.with_webview(move |native| {
        let mut sender = Some(send);
        let handler =
            DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                if let (Some(send), Some(args)) = (sender.take(), args) {
                    let mut text = PWSTR::null();
                    // SAFETY: the event initializes this out pointer; take_pwstr releases its COM allocation.
                    unsafe {
                        args.ParameterObjectAsJson(&mut text)?;
                    }
                    let _ = send.send(take_pwstr(text));
                }
                Ok(())
            }));
        // SAFETY: this callback runs on the controller's UI thread; the receiver retains the owned handler.
        let result = unsafe {
            native
                .controller()
                .CoreWebView2()
                .and_then(|core| {
                    core.GetDevToolsProtocolEventReceiver(&HSTRING::from("Tracing.tracingComplete"))
                })
                .and_then(|receiver| receiver.add_DevToolsProtocolEventReceived(&handler, &mut 0))
        };
        let _ = start.send(result);
    })?;
    started.await??;
    Ok(recv)
}

async fn evaluate(window: &WebviewWindow, expression: &str, by_value: bool) -> Result<Value> {
    let value = call(
        window,
        "Runtime.evaluate",
        json!({"expression": expression, "returnByValue": by_value}),
    )
    .await?;
    ensure!(
        value.get("exceptionDetails").is_none(),
        "Runtime evaluation failed"
    );
    Ok(value["result"].clone())
}

async fn capture(
    window: &WebviewWindow,
    out: &Path,
    complete: oneshot::Receiver<()>,
) -> Result<()> {
    let ended = listen_end(window).await?;
    let ua = evaluate(window, "navigator.userAgent", true).await?;
    call(
        window,
        "Tracing.start",
        json!({"categories": CATEGORIES, "transferMode":"ReturnAsStream",
        "streamFormat":"json", "streamCompression":"gzip"}),
    )
    .await?;
    window.eval("window.dispatchEvent(new Event('native224-ack-ready'))")?;
    tokio::time::timeout(Duration::from_secs(50), complete).await??;
    call(window, "Tracing.end", json!({})).await?;
    let status: Value =
        serde_json::from_str(&tokio::time::timeout(Duration::from_secs(20), ended).await??)?;
    ensure!(
        status["dataLossOccurred"] == false,
        "trace reported data loss"
    );
    let stream = status["stream"].as_str().context("missing trace stream")?;
    let mut file = std::fs::File::create(out.join("native-editor-trace.json.gz"))?;
    let mut bytes = 0;
    loop {
        let chunk = call(window, "IO.read", json!({"handle":stream,"size":1048576})).await?;
        let encoded = chunk["data"].as_str().context("missing stream data")?;
        ensure!(
            encoded.is_empty() || chunk["base64Encoded"] == true,
            "expected binary compressed trace"
        );
        let data = STANDARD.decode(encoded)?;
        bytes += data.len();
        ensure!(bytes <= 160 * 1024 * 1024, "trace exceeded 160 MiB");
        file.write_all(&data)?;
        if chunk["eof"] == true {
            break;
        }
    }
    file.flush()?;
    call(window, "IO.close", json!({"handle":stream})).await?;
    let count = evaluate(window, "window.native224Nodes.length", true).await?["value"]
        .as_u64()
        .context("missing retained glyph nodes")?;
    ensure!((1..=400).contains(&count), "invalid glyph node count");
    let mut backend = Vec::new();
    for i in 0..count {
        let obj = evaluate(window, &format!("window.native224Nodes[{i}]"), false).await?;
        let obj = obj["objectId"]
            .as_str()
            .context("expected retained DOM object")?;
        let res = call(window, "DOM.describeNode", json!({"objectId":obj})).await?;
        ensure!(res["node"]["nodeType"] == 3, "expected glyph text node");
        backend.push(
            res["node"]["backendNodeId"]
                .as_u64()
                .context("missing backend node ID")?,
        );
    }
    let edits = evaluate(window, "window.native224Edits", true).await?;
    let redraws = evaluate(window, "window.native224Redraws", true).await?;
    std::fs::write(
        out.join("native-editor-capture.json"),
        serde_json::to_vec_pretty(&json!({
            "browser": ua["value"], "trace":status,"bytes":bytes, "backendNodeIds":backend, "edits":edits["value"],
            "redraws": redraws["value"],
        }))?,
    )?;
    window.eval("window.dispatchEvent(new Event('native224-ack-complete'))")?;
    Ok(())
}
