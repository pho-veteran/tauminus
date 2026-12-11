// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Return only the encrypted version released to the authenticated caller.

use super::{Actor, Error, Route, enrollment};
use crate::{receiver, team_logs};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    vault: String,
    device: String,
    binding: String,
    version: String,
}

pub(super) fn release(
    actor: &Actor,
    request: &Request,
    action: team_logs::Action,
) -> Result<Vec<u8>, Error> {
    let version = crate::parse_hash(&request.version).map_err(|_| Error::Invalid)?;
    let mut db = receiver::database().map_err(|_| Error::Unavailable)?;
    let member = enrollment::verify(
        &mut db,
        actor,
        &request.vault,
        &request.device,
        &request.binding,
        Route::Logs(action),
    )?;
    let principal = team_logs::Member {
        vault: member.vault,
        device: member.device,
        subject: &member.card.user,
    };
    team_logs::release_current(&mut db, &principal, version, action, Some(actor.until)).map_err(
        |e| {
            if e.is::<postgres::Error>() {
                Error::Unavailable
            } else {
                Error::Denied
            }
        },
    )
}
