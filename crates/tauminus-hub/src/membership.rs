// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Bounded framing shared by the Hub and enrolled devices verifying an administrator's checkpoint.

use std::io::BufRead;
use tauminus_team::Entry;

pub const MAX_ENTRY: usize = 4 * 1024 * 1024;
pub const MAX_TOTAL: usize = 64 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 4096;

fn read_entry(
    input: &mut impl BufRead,
    remaining: usize,
) -> Result<Option<(Entry, usize)>, &'static str> {
    if input
        .fill_buf()
        .map_err(|_| "could not read membership log")?
        .is_empty()
    {
        return Ok(None);
    }
    let mut header = [0; 4];
    input
        .read_exact(&mut header)
        .map_err(|_| "incomplete record length")?;
    let len = u32::from_be_bytes(header) as usize;
    if len == 0 || len > MAX_ENTRY || len > remaining {
        return Err("membership log exceeds the record or size limit");
    }
    let mut bytes = vec![0; len];
    input
        .read_exact(&mut bytes)
        .map_err(|_| "incomplete membership entry")?;
    let entry = Entry::from_bytes(&bytes).map_err(|_| "invalid membership entry")?;
    Ok(Some((entry, len)))
}

pub fn read_entries(mut input: impl BufRead) -> Result<Vec<Entry>, &'static str> {
    let mut entries = Vec::new();
    let mut remaining = MAX_TOTAL;
    loop {
        let limit = if entries.len() == MAX_ENTRIES {
            0
        } else {
            remaining
        };
        let Some((entry, len)) = read_entry(&mut input, limit)? else {
            return Ok(entries);
        };
        entries.push(entry);
        remaining -= len;
    }
}

/// An enrolled profile can contain multiple accepted upload batches. Verify each
/// entry as it arrives, then require the independently supplied checkpoint.
pub fn read_verified(
    mut input: impl BufRead,
    pin: &tauminus_team::Invite,
) -> Result<tauminus_team::Log, &'static str> {
    let (first, _) = read_entry(&mut input, MAX_ENTRY)?.ok_or("empty membership history")?;
    let mut log = tauminus_team::Log::verify(&pin.first, [&first])
        .map_err(|_| "invalid membership history")?;
    while let Some((next, _)) = read_entry(&mut input, MAX_ENTRY)? {
        log = log
            .append([&next])
            .map_err(|_| "invalid membership history")?;
    }
    if !log.knows(pin.seq, &pin.head) {
        return Err("membership checkpoint is missing");
    }
    Ok(log)
}
