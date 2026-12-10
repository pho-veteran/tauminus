// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Both trusted local grants and invitations use the same authorization and
//! socket teardown. An invitation is selected explicitly, even on a paired peer.

use super::*;
use tokio::time::Instant;

// Expired invitations are reclaimed on admission before this cap can reject
// a new lease. No timer or task is allocated for a detached invitation.
const MAX_LEASES: usize = 4096;

#[derive(Debug, PartialEq, Eq, Hash)]
enum Key {
    Paired(Arc<[u8]>, SessionId),
    Lease([u8; 16]),
}

#[derive(Clone, Copy, Debug)]
struct Expiry {
    lease: WatchLease,
    wall: SystemTime,
    deadline: Instant,
}

impl Expiry {
    fn new(lease: WatchLease, wall: SystemTime) -> io::Result<Self> {
        let now = Instant::now();
        let remaining = wall
            .duration_since(SystemTime::now())
            .map_err(|_| denied())?;
        if remaining.is_zero() || remaining > MAX_WATCH_LEASE {
            return Err(denied());
        }
        Ok(Self {
            lease,
            wall,
            deadline: now + remaining,
        })
    }

    fn live(self) -> bool {
        Instant::now() < self.deadline && SystemTime::now() < self.wall
    }
}

#[derive(Debug)]
struct Grant {
    peer: Arc<[u8]>,
    session: SessionId,
    expiry: Option<Expiry>,
    revoked: watch::Sender<bool>,
}

impl Grant {
    fn live(&self) -> bool {
        if *self.revoked.borrow() {
            return false;
        }
        if self.expiry.is_some_and(|expiry| !expiry.live()) {
            // Once observed, wall-clock expiry also survives a clock correction.
            self.revoked.send_replace(true);
            return false;
        }
        true
    }
}

#[derive(Debug, Default)]
struct Registry {
    grants: HashMap<Key, Arc<Grant>>,
    bindings: HashMap<u64, Arc<Grant>>,
    next: u64,
}

#[derive(Clone, Copy)]
pub(super) enum Revocation<'a> {
    Device(&'a [u8]),
    Lease(WatchLease),
}

impl Revocation<'_> {
    fn matches(self, grant: &Grant) -> bool {
        match self {
            Self::Device(peer) => grant.peer.as_ref() == peer,
            Self::Lease(lease) => grant.expiry.is_some_and(|expiry| expiry.lease == lease),
        }
    }
}

#[derive(Debug, Default)]
pub(super) struct Rights(Mutex<Registry>);

impl Rights {
    fn lock(&self) -> std::sync::MutexGuard<'_, Registry> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(super) fn allow(&self, peer: &[u8], session: SessionId) {
        let peer: Arc<[u8]> = peer.into();
        self.lock()
            .grants
            .entry(Key::Paired(Arc::clone(&peer), session))
            .or_insert_with(|| {
                Arc::new(Grant {
                    peer,
                    session,
                    expiry: None,
                    revoked: watch::channel(false).0,
                })
            });
    }

    pub(super) fn allow_until(
        &self,
        peer: &[u8],
        lease: WatchLease,
        wall: SystemTime,
    ) -> io::Result<()> {
        let mut registry = self.lock();
        let expiry = Expiry::new(lease, wall)?;
        if registry.grants.len() >= MAX_LEASES {
            registry.grants.retain(|_, grant| grant.live());
            if registry
                .grants
                .values()
                .filter(|grant| grant.expiry.is_some())
                .count()
                >= MAX_LEASES
            {
                return Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "watch lease capacity reached",
                ));
            }
        }
        let std::collections::hash_map::Entry::Vacant(entry) =
            registry.grants.entry(Key::Lease(lease.id))
        else {
            return Err(io::Error::other("watch lease identity already in use"));
        };
        entry.insert(Arc::new(Grant {
            peer: peer.into(),
            session: lease.target.session,
            expiry: Some(expiry),
            revoked: watch::channel(false).0,
        }));
        Ok(())
    }

    pub(super) fn bind(
        self: &Arc<Self>,
        peer: &[u8],
        session: SessionId,
        lease_id: Option<[u8; 16]>,
    ) -> io::Result<Binding> {
        let key = lease_id.map_or_else(|| Key::Paired(peer.into(), session), Key::Lease);
        let mut registry = self.lock();
        let grant = registry
            .grants
            .get(&key)
            .filter(|grant| grant.peer.as_ref() == peer && grant.session == session && grant.live())
            .cloned()
            .ok_or_else(denied)?;
        if registry
            .bindings
            .values()
            .filter(|binding| binding.peer.as_ref() == peer)
            .count()
            >= MAX_PEER_WATCHES
        {
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "device watch capacity reached",
            ));
        }
        let id = registry.next.checked_add(1).ok_or_else(denied)?;
        registry.next = id;
        let revoked = grant.revoked.subscribe();
        let deadline = grant.expiry.map(|expiry| expiry.deadline);
        registry.bindings.insert(id, grant);
        Ok(Binding {
            rights: Arc::clone(self),
            id,
            revoked,
            deadline,
        })
    }

    pub(super) fn with_grant<T>(
        &self,
        id: u64,
        session: SessionId,
        visit: impl FnOnce() -> T,
    ) -> Option<T> {
        let registry = self.lock();
        let grant = registry.bindings.get(&id)?;
        (grant.session == session && grant.live()).then(visit)
    }

    pub(super) fn cancel(&self, revoke: Revocation<'_>) -> Vec<watch::Sender<bool>> {
        let mut registry = self.lock();
        match revoke {
            Revocation::Lease(lease) => {
                let key = Key::Lease(lease.id);
                if registry
                    .grants
                    .get(&key)
                    .is_some_and(|grant| revoke.matches(grant))
                {
                    registry.grants.remove(&key);
                }
            }
            Revocation::Device(_) => registry.grants.retain(|_, grant| !revoke.matches(grant)),
        }
        // A concurrent revoker may have removed the grant already. Every caller
        // still waits for sockets attached before its own revocation to close.
        registry
            .bindings
            .values()
            .filter(|grant| revoke.matches(grant))
            .map(|grant| {
                grant.revoked.send_replace(true);
                grant.revoked.clone()
            })
            .collect()
    }

    pub(super) async fn revoke(&self, revoke: Revocation<'_>) {
        for revoked in self.cancel(revoke) {
            revoked.closed().await;
        }
    }
}

impl DeviceAuthorizer for Rights {
    fn with_access(
        &self,
        connection: u64,
        session: SessionId,
        visit: &mut dyn FnMut(DeviceAccess),
    ) {
        let _ = self.with_grant(connection, session, || visit(DeviceAccess::Watch));
    }
}

pub(super) struct Binding {
    rights: Arc<Rights>,
    pub(super) id: u64,
    revoked: watch::Receiver<bool>,
    deadline: Option<Instant>,
}

impl Binding {
    pub(super) async fn ended(&mut self) {
        if let Some(deadline) = self.deadline {
            let _ = tokio::time::timeout_at(deadline, self.revoked.changed()).await;
        } else {
            let _ = self.revoked.changed().await;
        }
    }
}

impl Drop for Binding {
    fn drop(&mut self) {
        self.rights.lock().bindings.remove(&self.id);
    }
}
