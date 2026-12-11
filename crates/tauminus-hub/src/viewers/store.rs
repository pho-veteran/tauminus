// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Resolve viewer invitations under the same vault lock as membership changes.

use super::{Action, Actor, Error, Request, Response, Route, enrollment, hex, membership};
use crate::receiver;
use crate::viewer::Target;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use postgres::{Client, IsolationLevel, Row, Transaction};
use ring::{
    digest,
    rand::{SecureRandom as _, SystemRandom},
};
use tauminus_team::{DeviceId, VaultId};

const MAX_INVITATIONS: i64 = 128;
const MAX_ISSUE_RECEIPTS: i64 = 256;
const MAX_RETRY_WINDOW: i64 = 180;
pub(super) const MAX_LIFETIME: u32 = 24 * 60 * 60;

pub(super) fn execute(actor: &Actor, req: &Request) -> Result<Response, Error> {
    let mut db = receiver::database().map_err(|_| Error::Unavailable)?;
    let member = enrollment::verify(
        &mut db,
        actor,
        &req.vault,
        &req.device,
        &req.binding,
        Route::Invitations,
    )?;
    if let Action::Withdraw { invitation } = &req.action {
        return withdraw(&mut db, actor, &member, invitation);
    }
    let enrollment::Enrollment {
        vault,
        device,
        pin,
        card: candidate,
        certificate_hash,
        binding,
    } = member;
    let (owner, viewer) = participants(&mut db, vault, device, &req.action)?;
    if device != owner && device != viewer {
        return Err(Error::Denied);
    }
    let pair = membership::admit(&mut db, &actor.subject, pin, vault, owner, viewer)?;
    let card = if device == owner {
        &pair.owner
    } else {
        &pair.viewer
    };
    if card != &candidate {
        return Err(Error::Denied);
    }
    let (mut tx, now) = locked(&mut db, vault, &pair.pin, actor.until)?;

    let access = Access {
        actor,
        vault,
        device,
        owner,
        viewer,
        cert_hash: &certificate_hash,
        issued_at_checkpoint: i64::try_from(pair.pin.seq).map_err(|_| Error::Unavailable)?,
        owner_since: i64::try_from(pair.owner_since).map_err(|_| Error::Unavailable)?,
        binding: &binding,
        now,
    };
    let result = access.apply(&mut tx, &req.action)?;
    tx.commit()?;
    membership::record(vault, &pair);
    Ok(result)
}

fn locked<'a>(
    db: &'a mut Client,
    vault: VaultId,
    pin: &tauminus_team::Invite,
    until: i64,
) -> Result<(Transaction<'a>, i64), Error> {
    // Invitation counts and receipts live on other rows. Read their newly
    // committed values after any wait for the shared vault lock.
    let mut tx = db
        .build_transaction()
        .isolation_level(IsolationLevel::ReadCommitted)
        .start()?;
    let checkpoint = tx.query_one(receiver::LOCK, &[&&vault.0[..]])?;
    if receiver::checkpoint(&checkpoint).map_err(|_| Error::Unavailable)? != *pin {
        // A concurrent signed update may concern a different member. Poll again
        // against the new head before deciding this specific pair's eligibility.
        return Err(Error::Refreshing);
    }
    // Read the wall clock after waiting for the membership lock.
    let now: i64 = tx
        .query_one(
            "SELECT floor(extract(epoch FROM clock_timestamp()))::bigint",
            &[],
        )?
        .get(0);
    if now >= until {
        return Err(Error::Denied);
    }
    Ok((tx, now))
}

// Withdrawal is an owner operation even when the invited viewer has left.
// A current member may confirm an absent ticket without creating or changing anything.
fn withdraw(
    db: &mut Client,
    actor: &Actor,
    member: &enrollment::Enrollment,
    ticket: &str,
) -> Result<Response, Error> {
    let id: [u8; 32] = crate::parse_hex(ticket).ok_or(Error::Invalid)?;
    let log = membership::withdrawal_history(db, &actor.subject, member.vault, &member.pin)?;
    if log.device_at(member.device, member.pin.seq) != Some(&member.card)
        || log.role_at(&member.card.user, member.pin.seq).is_none()
    {
        return Err(Error::Denied);
    }
    let (mut tx, _) = locked(db, member.vault, &member.pin, actor.until)?;
    let row = tx.query_opt("SELECT owner_device,owner_cert FROM tauminus_hub.viewer_invitations WHERE vault=$1 AND id=$2", &[&&member.vault.0[..], &&id[..]])?;
    if let Some(row) = row {
        if fixed::<16>(&row, 0)? != member.device.0
            || fixed::<32>(&row, 1)? != member.certificate_hash
        {
            return Err(Error::Denied);
        }
        tx.execute(
            "DELETE FROM tauminus_hub.viewer_invitations WHERE vault=$1 AND id=$2",
            &[&&member.vault.0[..], &&id[..]],
        )?;
    }
    tx.commit()?;
    Ok(Response::Withdrawn)
}

fn participants(
    db: &mut Client,
    vault: VaultId,
    device: DeviceId,
    action: &Action,
) -> Result<(DeviceId, DeviceId), Error> {
    if let Action::Issue { viewer, .. } = action {
        return Ok((
            device,
            DeviceId(crate::parse_hex(viewer).ok_or(Error::Invalid)?),
        ));
    }
    let id: [u8; 32] =
        crate::parse_hex(action.ticket().ok_or(Error::Invalid)?).ok_or(Error::Invalid)?;
    let row = db
        .query_opt(
            "SELECT owner_device,viewer_device FROM tauminus_hub.viewer_invitations
         WHERE vault=$1 AND id=$2 AND expires_at>floor(extract(epoch FROM clock_timestamp()))",
            &[&&vault.0[..], &&id[..]],
        )?
        .ok_or(Error::Denied)?;
    Ok((DeviceId(fixed(&row, 0)?), DeviceId(fixed(&row, 1)?)))
}

struct Access<'a> {
    actor: &'a Actor,
    vault: VaultId,
    device: DeviceId,
    owner: DeviceId,
    viewer: DeviceId,
    cert_hash: &'a [u8; 32],
    issued_at_checkpoint: i64,
    owner_since: i64,
    binding: &'a [u8; 64],
    now: i64,
}

impl Access<'_> {
    fn apply(&self, tx: &mut Transaction<'_>, action: &Action) -> Result<Response, Error> {
        match action {
            Action::Issue {
                request_id,
                instance,
                session,
                lifetime,
                ..
            } => {
                let request = Issuance::parse(request_id, instance, *session, *lifetime, self.now)?;
                self.issue(tx, &request)
            }
            Action::Redeem { invitation } => self.invitation(tx, invitation)?.redeem(tx, self),
            Action::Host { invitation, target } => {
                self.invitation(tx, invitation)?.host(self, target)
            }
            Action::Acknowledge {
                invitation,
                target,
                lease,
                expires_at,
            } => self
                .invitation(tx, invitation)?
                .acknowledge(tx, self, target, lease, *expires_at),
            Action::Withdraw { .. } => Err(Error::Invalid),
        }
    }

    fn issue(&self, tx: &mut Transaction<'_>, request: &Issuance) -> Result<Response, Error> {
        if let Some(original) = request.recover(tx, self)? {
            return Ok(original);
        }
        tx.execute(
            "DELETE FROM tauminus_hub.viewer_issue_receipts WHERE vault=$1 AND retry_until <= $2",
            &[&&self.vault.0[..], &self.now],
        )?;
        tx.execute(
            "DELETE FROM tauminus_hub.viewer_invitations WHERE vault=$1
             AND (expires_at <= $2 OR viewer_seen_until <= $2)",
            &[&&self.vault.0[..], &self.now],
        )?;
        let counts = tx.query_one(
            "SELECT (SELECT count(*) FROM tauminus_hub.viewer_invitations WHERE vault=$1),
                    (SELECT count(*) FROM tauminus_hub.viewer_issue_receipts WHERE vault=$1)",
            &[&&self.vault.0[..]],
        )?;
        if counts.try_get::<_, i64>(0)? >= MAX_INVITATIONS
            || counts.try_get::<_, i64>(1)? >= MAX_ISSUE_RECEIPTS
        {
            return Err(Error::Capacity);
        }
        let until = self
            .actor
            .until
            .min(self.now.saturating_add(request.lifetime));
        let mut id = [0; 32];
        SystemRandom::new()
            .fill(&mut id)
            .map_err(|_| Error::Unavailable)?;
        tx.execute(
            "INSERT INTO tauminus_hub.viewer_invitations
             (id,vault,owner_device,owner_cert,viewer_device,instance,session_id,expires_at,issued_sequence)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            &[
                &&id[..],
                &&self.vault.0[..],
                &&self.device.0[..],
                &&self.cert_hash[..],
                &&self.viewer.0[..],
                &&request.instance[..],
                &&request.session[..],
                &until,
                &self.issued_at_checkpoint,
            ],
        )?;
        request.record(tx, self.vault, &id)?;
        Ok(Response::Issued {
            invitation: hex(&id),
            expires_at: until,
        })
    }

    fn invitation(&self, tx: &mut Transaction<'_>, ticket: &str) -> Result<Invitation, Error> {
        let id: [u8; 32] = crate::parse_hex(ticket).ok_or(Error::Invalid)?;
        let row = tx.query_opt(
            "SELECT owner_device,owner_cert,viewer_device,instance,session_id,expires_at,
             viewer_cert,viewer_until,lease_id,lease_until,viewer_binding,viewer_seen_until FROM tauminus_hub.viewer_invitations
             WHERE vault=$1 AND id=$2 AND expires_at>$3 AND issued_sequence >= $4",
            &[&&self.vault.0[..], &&id[..], &self.now, &self.owner_since],
        )?.ok_or(Error::Denied)?;
        let owner = DeviceId(fixed(&row, 0)?);
        let viewer = DeviceId(fixed(&row, 2)?);
        let instance = fixed(&row, 3)?;
        let session = u64::from_be_bytes(fixed(&row, 4)?);
        if owner != self.owner || viewer != self.viewer {
            return Err(Error::Denied);
        }
        let expires = row.try_get(5)?;
        Ok(Invitation {
            id,
            row,
            instance,
            session,
            expires,
        })
    }
}

struct Issuance {
    request_hash: digest::Digest,
    retry_until: i64,
    instance: [u8; 16],
    session: [u8; 8],
    lifetime: i64,
}

impl Issuance {
    fn parse(
        request_id: &str,
        instance: &str,
        session: u64,
        lifetime: u32,
        now: i64,
    ) -> Result<Self, Error> {
        let id: [u8; 24] = crate::parse_hex(request_id).ok_or(Error::Invalid)?;
        let deadline = id.first_chunk::<8>().ok_or(Error::Invalid)?;
        let retry_until = i64::from_be_bytes(*deadline);
        if retry_until <= now
            || retry_until > now.saturating_add(MAX_RETRY_WINDOW)
            || !(1..=MAX_LIFETIME).contains(&lifetime)
        {
            return Err(Error::Invalid);
        }
        Ok(Self {
            request_hash: digest::digest(&digest::SHA256, &id),
            retry_until,
            instance: crate::parse_hex(instance).ok_or(Error::Invalid)?,
            session: session.to_be_bytes(),
            lifetime: i64::from(lifetime),
        })
    }

    fn recover(
        &self,
        tx: &mut Transaction<'_>,
        access: &Access<'_>,
    ) -> Result<Option<Response>, Error> {
        // Keep the receipt when the grant is gone or its authenticated inputs differ.
        // Only a request ID with no receipt can create a new invitation.
        let row = tx.query_opt(
            "SELECT i.id,i.expires_at FROM tauminus_hub.viewer_issue_receipts r
             LEFT JOIN tauminus_hub.viewer_invitations i ON i.id=r.invitation
               AND i.vault=r.vault AND i.vault=$2 AND r.lifetime=$3
               AND i.owner_device=$4 AND i.owner_cert=$5 AND i.viewer_device=$6
               AND i.instance=$7 AND i.session_id=$8 AND i.issued_sequence >= $9
               AND r.retry_until > $10 AND i.expires_at > $10
               AND (i.viewer_seen_until IS NULL OR i.viewer_seen_until > $10)
             WHERE r.request_hash=$1",
            &[
                &self.request_hash.as_ref(),
                &&access.vault.0[..],
                &self.lifetime,
                &&access.owner.0[..],
                &&access.cert_hash[..],
                &&access.viewer.0[..],
                &&self.instance[..],
                &&self.session[..],
                &access.owner_since,
                &access.now,
            ],
        )?;
        let Some(row) = row else {
            return Ok(None);
        };
        let id = row.try_get::<_, Option<&[u8]>>(0)?.ok_or(Error::Denied)?;
        Ok(Some(Response::Issued {
            invitation: hex(id),
            expires_at: row.try_get(1)?,
        }))
    }

    fn record(&self, tx: &mut Transaction<'_>, vault: VaultId, id: &[u8; 32]) -> Result<(), Error> {
        // Another vault could concurrently present this nonce under its own lock.
        // Losing the unique insert rolls back the new grant in this transaction.
        let inserted = tx.execute(
            "INSERT INTO tauminus_hub.viewer_issue_receipts (request_hash,vault,invitation,lifetime,retry_until)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT (request_hash) DO NOTHING",
            &[
                &self.request_hash.as_ref(),
                &&vault.0[..],
                &&id[..],
                &self.lifetime,
                &self.retry_until,
            ],
        )?;
        if inserted == 0 {
            return Err(Error::Denied);
        }
        Ok(())
    }
}

struct Invitation {
    id: [u8; 32],
    row: Row,
    instance: [u8; 16],
    session: u64,
    expires: i64,
}

impl Invitation {
    fn redeem(&self, tx: &mut Transaction<'_>, access: &Access<'_>) -> Result<Response, Error> {
        if access.device != access.viewer {
            return Err(Error::Denied);
        }
        let already: Option<&[u8]> = self.row.try_get("viewer_cert")?;
        if already.is_some_and(|leaf| leaf != access.actor.leaf) {
            return Err(Error::Denied);
        }
        let until = access.actor.until.min(self.expires);
        let seen_until = until.min(access.now.saturating_add(12));
        if self
            .row
            .try_get::<_, Option<i64>>("viewer_seen_until")?
            .is_some_and(|seen| seen <= access.now)
        {
            return Err(Error::Denied);
        }
        if already.is_some() {
            tx.execute(
                "UPDATE tauminus_hub.viewer_invitations SET viewer_until=$2,viewer_seen_until=$3 WHERE id=$1",
                &[&&self.id[..], &until, &seen_until],
            )?;
        } else {
            tx.execute(
                "UPDATE tauminus_hub.viewer_invitations SET viewer_cert=$2,viewer_until=$3,viewer_binding=$4,viewer_seen_until=$5 WHERE id=$1",
                &[&&self.id[..], &access.actor.leaf, &until, &&access.binding[..], &seen_until],
            )?;
        }
        let lease: Option<&[u8]> = self.row.try_get("lease_id")?;
        let lease_until: Option<i64> = self.row.try_get("lease_until")?;
        match (lease, lease_until) {
            (Some(lease), Some(deadline)) if deadline.min(until) > access.now => {
                Ok(Response::Ready {
                    owner: hex(&access.owner.0),
                    instance: hex(&self.instance),
                    session: self.session,
                    lease: hex(lease),
                    expires_at: deadline.min(until),
                })
            }
            _ => Ok(Response::Pending),
        }
    }

    fn check_owner(&self, access: &Access<'_>) -> Result<(), Error> {
        if access.device != access.owner
            || self.row.try_get::<_, &[u8]>("owner_cert")? != access.cert_hash
        {
            return Err(Error::Denied);
        }
        Ok(())
    }

    fn host_binding(
        &self,
        access: &Access<'_>,
        target: &Target,
    ) -> Result<Option<(&[u8], i64)>, Error> {
        self.check_owner(access)?;
        if crate::parse_hex(&target.instance) != Some(self.instance)
            || target.session != self.session
        {
            return Err(Error::Denied);
        }
        let Some(leaf) = self.row.try_get::<_, Option<&[u8]>>("viewer_cert")? else {
            return Ok(None);
        };
        let until = self
            .row
            .try_get::<_, Option<i64>>("viewer_until")?
            .ok_or(Error::Denied)?
            .min(self.expires)
            .min(access.actor.until);
        if until <= access.now
            || self
                .row
                .try_get::<_, Option<i64>>("viewer_seen_until")?
                .is_none_or(|seen| seen <= access.now)
        {
            return Err(Error::Denied);
        }
        Ok(Some((leaf, until)))
    }

    fn host(&self, access: &Access<'_>, target: &Target) -> Result<Response, Error> {
        let Some((leaf, until)) = self.host_binding(access, target)? else {
            return Ok(Response::Pending);
        };
        Ok(Response::Bound {
            instance: hex(&self.instance),
            session: self.session,
            certificate: STANDARD.encode(leaf),
            binding: hex(self
                .row
                .try_get::<_, Option<&[u8]>>("viewer_binding")?
                .ok_or(Error::Denied)?),
            expires_at: until,
        })
    }

    fn acknowledge(
        &self,
        tx: &mut Transaction<'_>,
        access: &Access<'_>,
        target: &Target,
        lease: &str,
        expires_at: i64,
    ) -> Result<Response, Error> {
        let Some((_, authorized_until)) = self.host_binding(access, target)? else {
            return Ok(Response::Pending);
        };
        let handle: [u8; 16] = crate::parse_hex(lease).ok_or(Error::Invalid)?;
        if expires_at <= access.now || expires_at > authorized_until {
            return Err(Error::Denied);
        }
        let prior: Option<&[u8]> = self.row.try_get("lease_id")?;
        let deadline: Option<i64> = self.row.try_get("lease_until")?;
        if deadline.is_some_and(|d| d > access.now) && prior != Some(&handle[..]) {
            return Err(Error::Denied);
        }
        tx.execute(
            "UPDATE tauminus_hub.viewer_invitations SET lease_id=$2,lease_until=$3 WHERE id=$1",
            &[&&self.id[..], &&handle[..], &expires_at],
        )?;
        Ok(Response::Acknowledged)
    }
}

fn fixed<const N: usize>(row: &Row, column: usize) -> Result<[u8; N], Error> {
    row.try_get::<_, &[u8]>(column)?
        .try_into()
        .map_err(|_| Error::Unavailable)
}
