// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Build the indexed eligibility check from each verified membership commit.

use super::{Error, LOCK, checkpoint, current};
use postgres::{Client, Transaction};
use std::collections::BTreeMap;
use tauminus_team::{Log, VaultId};

pub(super) fn replace(tx: &mut Transaction<'_>, log: &Log) -> Result<(), Error> {
    let vault = log.vault();
    let mut devices = Vec::new();
    let mut subjects = Vec::new();
    let mut signing = Vec::new();
    let mut sealing = Vec::new();
    let mut hosting = Vec::new();
    let mut member_grants = BTreeMap::new();
    for card in log.active_devices() {
        let since = member_grants
            .entry(&card.user)
            .or_insert_with(|| log.use_granted_since(&card.user));
        hosting.push((*since).map(i64::try_from).transpose()?);
        devices.push(card.id().0.to_vec());
        subjects.push(card.user.as_str());
        signing.push(&card.sign[..]);
        sealing.push(&card.seal[..]);
    }
    tx.execute(
        "DELETE FROM tauminus_hub.viewer_members WHERE vault=$1",
        &[&&vault.0[..]],
    )?;
    tx.execute(
        "INSERT INTO tauminus_hub.viewer_members (vault,device,subject,sign_key,seal_key,host_since)
         SELECT $1, device, subject, sign_key, seal_key, host_since
         FROM unnest($2::bytea[], $3::text[], $4::bytea[], $5::bytea[], $6::bigint[])
         AS m(device,subject,sign_key,seal_key,host_since)",
        &[
            &&vault.0[..],
            &devices,
            &subjects,
            &signing,
            &sealing,
            &hosting,
        ],
    )?;
    // Reclaim pending and admitted invitations as soon as either peer loses
    // its role. This runs under the same vault lock as ordinary admission.
    tx.execute(
        "DELETE FROM tauminus_hub.viewer_invitations i WHERE i.vault=$1 AND
        (NOT EXISTS (SELECT 1 FROM tauminus_hub.viewer_members m
             WHERE m.vault=i.vault AND m.device=i.owner_device AND i.issued_sequence >= m.host_since)
         OR NOT EXISTS (SELECT 1 FROM tauminus_hub.viewer_members m
             WHERE m.vault=i.vault AND m.device=i.viewer_device))",
        &[&&vault.0[..]],
    )?;
    tx.execute(
        "UPDATE tauminus_hub.vaults SET viewer_membership_head=$2 WHERE id=$1",
        &[&&vault.0[..], &&log.head().1[..]],
    )?;
    Ok(())
}

// Upgrade one pre-existing vault at a time. A concurrent membership writer
// installs its own projection under the same lock.
pub(super) fn backfill(db: &mut Client) -> Result<(), Error> {
    while let Some(row) = db.query_opt(
        "SELECT id FROM tauminus_hub.vaults
         WHERE viewer_membership_head IS DISTINCT FROM head_hash ORDER BY id LIMIT 1",
        &[],
    )? {
        let vault = VaultId(row.try_get::<_, &[u8]>(0)?.try_into()?);
        let log = current(db, vault, None, |_| {})?;
        let mut tx = db.transaction()?;
        if checkpoint(&tx.query_one(LOCK, &[&&vault.0[..]])?)? == log.invite() {
            replace(&mut tx, &log)?;
        }
        tx.commit()?;
    }
    Ok(())
}
