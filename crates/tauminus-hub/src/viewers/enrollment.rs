// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Bind the caller authenticated by OAuth and mTLS to the enrolled device.

use super::{Actor, Error, Route, membership};
use postgres::Client;
use ring::digest;
use tauminus_team::{DeviceCard, DeviceId, Invite, VaultId};

pub(super) struct Enrollment {
    pub(super) vault: VaultId,
    pub(super) device: DeviceId,
    pub(super) pin: Invite,
    pub(super) card: DeviceCard,
    pub(super) certificate_hash: [u8; 32],
    pub(super) binding: [u8; 64],
}

/// Each operation also checks its permission against the signed history under the vault lock.
pub(super) fn verify(
    db: &mut Client,
    actor: &Actor,
    vault: &str,
    device: &str,
    binding: &str,
    route: Route,
) -> Result<Enrollment, Error> {
    let vault = VaultId(crate::parse_hex(vault).ok_or(Error::Invalid)?);
    let device = DeviceId(crate::parse_hex(device).ok_or(Error::Invalid)?);
    let binding = crate::parse_hex(binding).ok_or(Error::Invalid)?;
    let (pin, card) = membership::eligible(db, vault, device, &actor.subject)?;
    let certificate_hash = digest::digest(&digest::SHA256, &actor.leaf)
        .as_ref()
        .try_into()
        .map_err(|_| Error::Unavailable)?;
    match route {
        Route::Invitations => {
            card.verify_viewer_certificate(&actor.audience, vault, &certificate_hash, &binding)
        }
        Route::Logs(_) => {
            card.verify_log_certificate(&actor.audience, vault, &certificate_hash, &binding)
        }
    }
    .map_err(|_| Error::Denied)?;
    Ok(Enrollment {
        vault,
        device,
        pin,
        card,
        certificate_hash,
        binding,
    })
}
