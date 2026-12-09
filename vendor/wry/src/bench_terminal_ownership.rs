// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Timestamps around the real quiet-channel WKWebView evaluation in the terminal benchmark.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

pub struct Mark {
  pub channel: u32,
  pub index: usize,
  pub before: f64,
  pub after: f64,
}

struct Trace {
  now: fn() -> f64,
  channel: AtomicU64,
  marks: Mutex<Vec<Mark>>,
  requests: Mutex<Vec<(u32, f64)>>,
}
static TRACE: OnceLock<Trace> = OnceLock::new();

pub fn enable(now: fn() -> f64) {
  TRACE.get_or_init(|| Trace {
    now,
    channel: AtomicU64::new(u64::MAX),
    marks: Mutex::new(Vec::new()),
    requests: Mutex::new(Vec::new()),
  });
}

pub fn scheme_start() -> Option<f64> {
  TRACE.get().map(|t| (t.now)())
}

pub fn scheme_request(callback: Option<u32>, entered: Option<f64>) {
  if let (Some(t), Some(callback), Some(entered)) = (TRACE.get(), callback, entered) {
    let mut requests = t.requests.lock().unwrap();
    if requests.len() < 8192 {
      requests.push((callback, entered));
    }
  }
}

pub fn take_request(callback: u32) -> Option<f64> {
  let mut requests = TRACE.get()?.requests.lock().unwrap();
  let index = requests.iter().position(|(id, _)| *id == callback)?;
  Some(requests.swap_remove(index).1)
}

pub fn select(channel: u32) {
  if let Some(trace) = TRACE.get() {
    trace.channel.store(u64::from(channel), Ordering::Relaxed);
  }
}

pub fn take() -> Vec<Mark> {
  TRACE
    .get()
    .map_or_else(Vec::new, |t| std::mem::take(&mut *t.marks.lock().unwrap()))
}

// Tauri 2.13's short raw path. Only read the channel and index. The large-data
// fetch path and unrelated callbacks never produce a mark.
fn address(js: &str, selected: u64) -> Option<(u32, usize)> {
  if js.len() > 2048 {
    return None;
  }
  let rest = js.strip_prefix("window.__TAURI_INTERNALS__.runCallback(")?;
  let (channel, rest) = rest.split_once(", { message: new Uint8Array([")?;
  let channel = channel.parse::<u32>().ok()?;
  if u64::from(channel) != selected {
    return None;
  }
  let (_, index) = rest.rsplit_once("]).buffer, index: ")?;
  Some((channel, index.strip_suffix(" })")?.parse().ok()?))
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
pub(crate) fn begin(js: &str) -> Option<(u32, usize, f64)> {
  let t = TRACE.get()?;
  let (channel, index) = address(js, t.channel.load(Ordering::Relaxed))?;
  Some((channel, index, (t.now)()))
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
pub(crate) fn end(stamp: Option<(u32, usize, f64)>) {
  if let (Some(t), Some((channel, index, before))) = (TRACE.get(), stamp) {
    let after = (t.now)();
    let mut marks = t.marks.lock().unwrap();
    if marks.len() < 8192 {
      marks.push(Mark {
        channel,
        index,
        before,
        after,
      });
    }
  }
}

#[cfg(test)]
mod tests {
  use super::address;

  #[test]
  fn joins_only_the_original_direct_raw_callback() {
    let script = "window.__TAURI_INTERNALS__.runCallback(71, { message: new Uint8Array([88]).buffer, index: 12 })";
    assert_eq!(address(script, 71), Some((71, 12)));
    super::enable(|| 12.5);
    super::select(71);
    super::scheme_request(Some(106), super::scheme_start());
    assert_eq!(super::take_request(107), None);
    assert_eq!(super::take_request(106), Some(12.5));
    assert_eq!(super::take_request(106), None);
    super::end(super::begin(script));
    let marks = super::take();
    assert_eq!(marks.len(), 1);
    assert_eq!(
      (
        marks[0].channel,
        marks[0].index,
        marks[0].before,
        marks[0].after
      ),
      (71, 12, 12.5, 12.5)
    );
    assert!(super::take().is_empty());
    assert_eq!(address(script, 17), None);
    assert_eq!(address(&script.replace("71", "bad"), 71), None);
    assert_eq!(
      address(&script.replace("new Uint8Array([88]).buffer", "42"), 71),
      None
    );
    assert_eq!(
      address(
        "window.__TAURI_INTERNALS__.invoke('plugin:__TAURI_CHANNEL__|fetch')",
        71
      ),
      None
    );
  }
}
