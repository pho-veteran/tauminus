// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Resolve viewer invitations under the same vault lock as membership changes.

use super::{Action, Actor, Error, Request, Response, hex};
use crate::receiver;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use postgres::Row;
use ring::rand::{SecureRandom as _, SystemRandom};
use tauminus_team::{DeviceCard, DeviceId, Log, VaultId};

const MAX_INVITATIONS: i64 = 128;
pub(super) const MAX_LIFETIME: u32 = 24 * 60 * 60;

fn member(log: &Log, device: DeviceId) -> Result<&DeviceCard, Error> {
    let seq = log.head().0;
    let card = log.device_at(device, seq).ok_or(Error::Denied)?;
    log.role_at(&card.user, seq).ok_or(Error::Denied)?;
    Ok(card)
}

pub(super) fn execute(actor: Actor, req: Request) -> Result<Response, Error> {
    let vault = VaultId(crate::parse_hex(&req.vault).ok_or(Error::Invalid)?);
    let device = DeviceId(crate::parse_hex(&req.device).ok_or(Error::Invalid)?);
    let binding = crate::parse_hex(&req.binding).ok_or(Error::Invalid)?;
    let mut db = receiver::database().map_err(|_| Error::Unavailable)?;
    let log = receiver::current(&mut db, vault, None, |_| {}).map_err(|_| Error::Denied)?;
    let card = member(&log, device)?;
    let cert_hash = ring::digest::digest(&ring::digest::SHA256, &actor.leaf);
    let cert_hash: &[u8; 32] = cert_hash
        .as_ref()
        .try_into()
        .map_err(|_| Error::Unavailable)?;
    if card.user.as_str() != actor.subject {
        return Err(Error::Denied);
    }
    card.verify_viewer_certificate(&actor.audience, vault, cert_hash, &binding)
        .map_err(|_| Error::Denied)?;
    let mut tx = db.transaction()?;
    let checkpoint = tx.query_one(receiver::LOCK, &[&&vault.0[..]])?;
    if receiver::checkpoint(&checkpoint).map_err(|_| Error::Unavailable)? != log.invite() {
        return Err(Error::Denied);
    }
    // Read the wall clock after waiting for the membership lock.
    let now: i64 = tx
        .query_one(
            "SELECT floor(extract(epoch FROM clock_timestamp()))::bigint",
            &[],
        )?
        .get(0);
    if now >= actor.until {
        return Err(Error::Denied);
    }
    let result = match req.action {
        Action::Issue {
            viewer,
            instance,
            session,
            lifetime,
        } => {
            let viewer = DeviceId(crate::parse_hex(&viewer).ok_or(Error::Invalid)?);
            let instance: [u8; 16] = crate::parse_hex(&instance).ok_or(Error::Invalid)?;
            if !(1..=MAX_LIFETIME).contains(&lifetime) {
                return Err(Error::Invalid);
            }
            log.check_use(device, false).map_err(|_| Error::Denied)?;
            if member(&log, viewer)?.user == card.user {
                return Err(Error::Denied);
            }
            tx.execute(
                "DELETE FROM tauminus_hub.viewer_invitations WHERE vault=$1 AND expires_at <= $2",
                &[&&vault.0[..], &now],
            )?;
            let active: i64 = tx
                .query_one(
                    "SELECT count(*) FROM tauminus_hub.viewer_invitations WHERE vault=$1",
                    &[&&vault.0[..]],
                )?
                .get(0);
            if active >= MAX_INVITATIONS {
                return Err(Error::Capacity);
            }
            let until = actor.until.min(now.saturating_add(i64::from(lifetime)));
            let mut id = [0; 32];
            SystemRandom::new()
                .fill(&mut id)
                .map_err(|_| Error::Unavailable)?;
            tx.execute(
                "INSERT INTO tauminus_hub.viewer_invitations
                (id,vault,owner_device,owner_cert,viewer_device,instance,session_id,expires_at)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
                &[
                    &&id[..],
                    &&vault.0[..],
                    &&device.0[..],
                    &&cert_hash[..],
                    &&viewer.0[..],
                    &&instance[..],
                    &&session.to_be_bytes()[..],
                    &until,
                ],
            )?;
            Response::Issued {
                invitation: hex(&id),
                expires_at: until,
            }
        }
        operation => {
            let ticket = operation.ticket().ok_or(Error::Invalid)?;
            let id: [u8; 32] = crate::parse_hex(ticket).ok_or(Error::Invalid)?;
            let row = tx
                .query_opt(
                    "SELECT owner_device,owner_cert,viewer_device,instance,session_id,expires_at,
                viewer_cert,viewer_until,lease_id,lease_until FROM tauminus_hub.viewer_invitations
                WHERE vault=$1 AND id=$2 AND expires_at>$3",
                    &[&&vault.0[..], &&id[..], &now],
                )?
                .ok_or(Error::Denied)?;
            let owner = DeviceId(fixed(&row, 0)?);
            let viewer = DeviceId(fixed(&row, 2)?);
            let instance: [u8; 16] = fixed(&row, 3)?;
            let session = u64::from_be_bytes(fixed(&row, 4)?);
            if device != owner && device != viewer {
                return Err(Error::Denied);
            }
            // Losing either enrollment ends the invitation. Old device IDs cannot
            // be enrolled again in the signed membership history.
            log.check_use(owner, false).map_err(|_| Error::Denied)?;
            member(&log, viewer)?;
            let expires: i64 = row.try_get(5)?;
            match operation {
                Action::Redeem { .. } if device == viewer => {
                    let already: Option<&[u8]> = row.try_get(6)?;
                    if already.is_some_and(|leaf| leaf != actor.leaf) {
                        return Err(Error::Denied);
                    }
                    let until = actor.until.min(expires);
                    tx.execute("UPDATE tauminus_hub.viewer_invitations SET viewer_cert=$2,viewer_until=$3 WHERE id=$1", &[&&id[..], &actor.leaf, &until])?;
                    let lease: Option<&[u8]> = row.try_get(8)?;
                    let lease_until: Option<i64> = row.try_get(9)?;
                    match (lease, lease_until) {
                        (Some(lease), Some(deadline)) if deadline.min(until) > now => {
                            Response::Ready {
                                owner: hex(&owner.0),
                                instance: hex(&instance),
                                session,
                                lease: hex(lease),
                                expires_at: deadline.min(until),
                            }
                        }
                        _ => Response::Pending,
                    }
                }
                Action::Host { ref target, .. } | Action::Acknowledge { ref target, .. }
                    if device == owner
                        && row.try_get::<_, &[u8]>(1)? == cert_hash
                        && crate::parse_hex(&target.instance) == Some(instance)
                        && target.session == session =>
                {
                    let Some(leaf) = row.try_get::<_, Option<&[u8]>>(6)? else {
                        return Ok(Response::Pending);
                    };
                    let authorized_until = row
                        .try_get::<_, Option<i64>>(7)?
                        .ok_or(Error::Denied)?
                        .min(expires)
                        .min(actor.until);
                    if authorized_until <= now {
                        return Err(Error::Denied);
                    }
                    if let Action::Acknowledge {
                        lease, expires_at, ..
                    } = operation
                    {
                        let handle: [u8; 16] = crate::parse_hex(&lease).ok_or(Error::Invalid)?;
                        if expires_at <= now || expires_at > authorized_until {
                            return Err(Error::Denied);
                        }
                        let prior: Option<&[u8]> = row.try_get(8)?;
                        let deadline: Option<i64> = row.try_get(9)?;
                        if deadline.is_some_and(|d| d > now) && prior != Some(&handle[..]) {
                            return Err(Error::Denied);
                        }
                        tx.execute("UPDATE tauminus_hub.viewer_invitations SET lease_id=$2,lease_until=$3 WHERE id=$1",
                            &[&&id[..],&&handle[..],&expires_at])?;
                        Response::Acknowledged
                    } else {
                        Response::Bound {
                            instance: hex(&instance),
                            session,
                            certificate: STANDARD.encode(leaf),
                            expires_at: authorized_until,
                        }
                    }
                }
                Action::Withdraw { .. }
                    if device == owner && row.try_get::<_, &[u8]>(1)? == cert_hash =>
                {
                    tx.execute(
                        "DELETE FROM tauminus_hub.viewer_invitations WHERE id=$1",
                        &[&&id[..]],
                    )?;
                    Response::Withdrawn
                }
                _ => return Err(Error::Denied),
            }
        }
    };
    tx.commit()?;
    Ok(result)
}

fn fixed<const N: usize>(row: &Row, column: usize) -> Result<[u8; N], Error> {
    row.try_get::<_, &[u8]>(column)?
        .try_into()
        .map_err(|_| Error::Unavailable)
}
