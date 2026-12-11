// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Authenticate a pair at a signed checkpoint. Active pairs keep only two
//! public cards, so an unrelated cold vault cannot evict a live share.

use super::Error;
use crate::receiver;
use postgres::Client;
use std::{
    collections::{HashMap, VecDeque},
    hash::{BuildHasher as _, RandomState},
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauminus_team::{DeviceCard, DeviceId, Invite, Log, UserId, VaultId};

pub(super) fn eligible(
    db: &mut Client,
    vault: VaultId,
    device: DeviceId,
    subject: &str,
) -> Result<(Invite, DeviceCard), Error> {
    let row = db.query_opt(
        "SELECT v.first_hash,v.sequence,v.head_hash,m.sign_key,m.seal_key FROM tauminus_hub.vaults v
         JOIN tauminus_hub.viewer_members m ON m.vault=v.id
         WHERE v.id=$1 AND m.device=$2 AND m.subject=$3 AND v.viewer_membership_head=v.head_hash",
        &[&&vault.0[..], &&device.0[..], &subject],
    )?.ok_or(Error::Denied)?;
    let pin = receiver::checkpoint(&row).map_err(|_| Error::Unavailable)?;
    let card = DeviceCard {
        user: UserId::new(subject).map_err(|_| Error::Denied)?,
        sign: row
            .try_get::<_, &[u8]>(3)?
            .try_into()
            .map_err(|_| Error::Unavailable)?,
        seal: row
            .try_get::<_, &[u8]>(4)?
            .try_into()
            .map_err(|_| Error::Unavailable)?,
    };
    if card.id() != device {
        return Err(Error::Denied);
    }
    Ok((pin, card))
}

pub(super) struct Pair {
    pub(super) pin: Invite,
    pub(super) owner: DeviceCard,
    pub(super) viewer: DeviceCard,
    pub(super) owner_since: u64,
}

type PairKey = (VaultId, DeviceId, DeviceId);
struct RecentPair {
    pair: Arc<Pair>,
    touched: Instant,
}
const MAX_PAIRS: usize = 4096;
// Both peers poll every two seconds. A viewer has already lost admission
// after twelve seconds without a successful heartbeat.
const IDLE: Duration = Duration::from_secs(30);
static PAIRS: LazyLock<Mutex<HashMap<PairKey, RecentPair>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SUBJECT_HASH: LazyLock<RandomState> = LazyLock::new(RandomState::new);
static COLD: [Mutex<()>; 4] = [const { Mutex::new(()) }; 4];

fn cached(key: PairKey, pin: &Invite) -> Option<Arc<Pair>> {
    let pairs = PAIRS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let entry = pairs.get(&key)?;
    (entry.pair.pin == *pin).then(|| Arc::clone(&entry.pair))
}

// Concurrent new pairs at one checkpoint reuse its verified history. Only
// four cold lanes enter this eight-slot cache, leaving room while others wait.
type Slot = Arc<Mutex<Option<Arc<Log>>>>;
static HISTORY: Mutex<VecDeque<(VaultId, Slot)>> = Mutex::new(VecDeque::new());
fn history(db: &mut Client, vault: VaultId, pin: &Invite) -> Result<Arc<Log>, Error> {
    let slot = {
        let mut slots = HISTORY
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let entry = if let Some(index) = slots.iter().position(|(id, _)| *id == vault) {
            slots.remove(index).ok_or(Error::Unavailable)?
        } else {
            if slots.len() >= 8 {
                let idle = slots
                    .iter()
                    .position(|(_, slot)| Arc::strong_count(slot) == 1)
                    .ok_or(Error::Unavailable)?;
                slots.remove(idle);
            }
            (vault, Slot::default())
        };
        let slot = Arc::clone(&entry.1);
        slots.push_back(entry);
        slot
    };
    let mut state = slot
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(log) = state.as_ref().filter(|log| log.invite() == *pin) {
        return Ok(Arc::clone(log));
    }
    let verified = receiver::current(db, vault, Some((pin.seq, pin.head)), |_| {});
    let Ok(verified) = verified else {
        let row = db
            .query_opt(
                "SELECT first_hash,sequence,head_hash FROM tauminus_hub.vaults WHERE id=$1",
                &[&&vault.0[..]],
            )?
            .ok_or(Error::Denied)?;
        let latest = receiver::checkpoint(&row).map_err(|_| Error::Unavailable)?;
        return Err(if latest == *pin {
            Error::Denied
        } else {
            Error::Refreshing
        });
    };
    let log = Arc::new(verified);
    *state = Some(Arc::clone(&log));
    Ok(log)
}

// New admissions and withdrawals share four nonblocking history lanes. One
// signed-in account can occupy at most its own lane.
fn cold_worker(subject: &str) -> Option<std::sync::MutexGuard<'static, ()>> {
    let lane = usize::from(SUBJECT_HASH.hash_one(subject).to_le_bytes()[0]) % COLD.len();
    match COLD[lane].try_lock() {
        Ok(worker) => Some(worker),
        Err(std::sync::TryLockError::Poisoned(error)) => Some(error.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => None,
    }
}

pub(super) fn withdrawal_history(
    db: &mut Client,
    subject: &str,
    vault: VaultId,
    pin: &Invite,
) -> Result<Arc<Log>, Error> {
    let _worker = cold_worker(subject).ok_or(Error::Refreshing)?;
    history(db, vault, pin)
}

pub(super) fn admit(
    db: &mut Client,
    subject: &str,
    pin: Invite,
    vault: VaultId,
    owner: DeviceId,
    viewer: DeviceId,
) -> Result<Arc<Pair>, Error> {
    let key = (vault, owner, viewer);
    if let Some(pair) = cached(key, &pin) {
        return Ok(pair);
    }
    let Some(_worker) = cold_worker(subject) else {
        let pairs = PAIRS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let active = pairs.get(&key).is_some_and(|p| p.touched.elapsed() < IDLE);
        return Err(if active {
            Error::Refreshing
        } else {
            Error::Unavailable
        });
    };
    let log = history(db, vault, &pin)?;
    log.check_use(owner, false).map_err(|_| Error::Denied)?;
    let owner = log.device_at(owner, pin.seq).ok_or(Error::Denied)?;
    let viewer = log.device_at(viewer, pin.seq).ok_or(Error::Denied)?;
    if owner.user == viewer.user || log.role_at(&viewer.user, pin.seq).is_none() {
        return Err(Error::Denied);
    }
    let owner_since = log.use_granted_since(&owner.user).ok_or(Error::Denied)?;
    Ok(Arc::new(Pair {
        pin,
        owner_since,
        owner: owner.clone(),
        viewer: viewer.clone(),
    }))
}

// Only a successful control-plane transaction retains or refreshes a pair.
// When all cache slots serve live pairs, a verified request still completes.
pub(super) fn record(vault: VaultId, pair: &Arc<Pair>) {
    let key = (vault, pair.owner.id(), pair.viewer.id());
    let mut pairs = PAIRS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let touched = Instant::now();
    if let Some(entry) = pairs.get_mut(&key) {
        entry.pair = Arc::clone(pair);
        entry.touched = touched;
        return;
    }
    if pairs.len() >= MAX_PAIRS {
        pairs.retain(|_, entry| touched.duration_since(entry.touched) < IDLE);
        if pairs.len() >= MAX_PAIRS {
            return;
        }
    }
    pairs.insert(
        key,
        RecentPair {
            pair: Arc::clone(pair),
            touched,
        },
    );
}
