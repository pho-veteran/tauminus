// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Timestamps for the synthetic quiet-pane key. Native input, PTY I/O and output dispatch share a clock.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

static CLOCK: OnceLock<Instant> = OnceLock::new();
static NEXT_WRITE: AtomicU64 = AtomicU64::new(0);

pub fn elapsed_ms() -> f64 {
    CLOCK.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

pub fn begin(sequence: u64, index: u64, key: u8) {
    if sequence <= u64::from(u32::MAX) && index < 1 << 24 && matches!(key, b'X' | b'Y') {
        NEXT_WRITE.store(
            (sequence << 32) | (index << 8) | u64::from(key),
            Ordering::Release,
        );
    }
}

pub(crate) fn arm(lane: &AtomicU64, data: &[u8]) -> u64 {
    let [key @ (b'X' | b'Y')] = data else {
        return 0;
    };
    let marker = NEXT_WRITE.load(Ordering::Acquire);
    if marker as u8 != *key
        || NEXT_WRITE
            .compare_exchange(marker, 0, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return 0;
    }
    lane.store(marker, Ordering::Release);
    marker
}

pub(crate) fn written(marker: u64) {
    if marker != 0 {
        tracing::debug!(
            sequence = marker >> 32,
            index = (marker >> 8) & 0xffffff,
            native_ms = elapsed_ms(),
            "bench quiet PTY write returned"
        );
    }
}

pub(crate) fn read(lane: &AtomicU64, data: &[u8]) {
    let marker = lane.load(Ordering::Acquire);
    if marker != 0
        && data.contains(&(marker as u8))
        && lane
            .compare_exchange(marker, 0, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        tracing::debug!(
            sequence = marker >> 32,
            index = (marker >> 8) & 0xffffff,
            native_ms = elapsed_ms(),
            "bench quiet PTY echo read"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_only_the_armed_writer_and_its_echo() {
        let flood = AtomicU64::new(0);
        let quiet = AtomicU64::new(0);
        begin(7, 29, b'X');
        assert_eq!(arm(&flood, b"Y"), 0);
        assert_eq!(arm(&flood, b"XX"), 0);
        let marker = arm(&quiet, b"X");
        assert_eq!(marker >> 32, 7);
        assert_eq!((marker >> 8) & 0xffffff, 29);
        assert_eq!(arm(&flood, b"X"), 0);
        read(&flood, b"X");
        read(&quiet, b"unrelated");
        assert_eq!(quiet.load(Ordering::Relaxed), marker);
        read(&quiet, b"\rX");
        assert_eq!(quiet.load(Ordering::Relaxed), 0);
    }
}
