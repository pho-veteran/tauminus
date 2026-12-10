// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Read-only session transport for a host that has provisioned peer certificates.
//! The host owns its listener and assigns grants locally. TLS authenticates both
//! ends. The client's only request is the host-issued runtime instance followed
//! by its big-endian session number. An invitation protocol also includes the
//! host's 16-byte lease ID. The response is a length-prefixed tail and
//! live chunks in v2. In v3, a checkpoint precedes ordered bytes and grid changes.
//! A quiet or blocked subscription expires; its grant can reconnect.

use std::{
    collections::HashMap,
    io,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tauminus_app::{DeviceAccess, DeviceAuthorizer, RECENT_OUTPUT, SessionManager};
use tauminus_domain::SessionId;
use tokio::{
    io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _},
    net::TcpStream,
    sync::{Semaphore, watch},
    time::timeout,
};
use tokio_rustls::{
    TlsAcceptor, TlsConnector,
    rustls::{
        ClientConfig, RootCertStore, ServerConfig,
        crypto::{SecureRandom, ring},
        pki_types::{CertificateDer, PrivateKeyDer, ServerName},
        server::WebPkiClientVerifier,
        version::TLS13,
    },
};

mod grants;
mod screen;
use grants::{Revocation, Rights};
pub use screen::{CheckpointUnavailable, WatchScreen, WatchScreenFrame};

const SCREEN_PROTOCOL: &[u8] = b"tauminus.watch.v3";
const PROTOCOL: &[u8] = b"tauminus.watch.v2";
const LEASE_SCREEN_PROTOCOL: &[u8] = b"tauminus.watch.lease.v3";
const LEASE_PROTOCOL: &[u8] = b"tauminus.watch.lease.v2";
/// Maximum lifetime the host accepts for an invitation.
pub const MAX_WATCH_LEASE: Duration = Duration::from_secs(24 * 60 * 60);
const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
const IDLE_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_PEER_WATCHES: usize = 4;

/// Names a live session without granting access. Keep both fields when
/// reconnecting: session numbers start over when the session manager restarts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WatchTarget {
    pub instance: [u8; 16],
    pub session: SessionId,
}

/// Host-issued identifier for one viewer invitation. A connection also needs
/// the enrolled leaf certificate and its private key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WatchLease {
    pub target: WatchTarget,
    pub id: [u8; 16],
}

fn random_id(random: &dyn SecureRandom) -> io::Result<[u8; 16]> {
    let mut id = [0; 16];
    random
        .fill(&mut id)
        .map_err(|_| io::Error::other("watch identity unavailable"))?;
    Ok(id)
}

fn denied() -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, "watch unavailable")
}

/// Opt-in acceptor. The caller supplies a private trust store for client
/// certificates and its own TLS identity, then serves already accepted sockets.
#[derive(Clone)]
pub struct WatchHost {
    tls: TlsAcceptor,
    rights: Arc<Rights>,
    sessions: Arc<SessionManager>,
    capacity: Arc<Semaphore>,
    instance: [u8; 16],
    random: &'static dyn SecureRandom,
    idle_timeout: Duration,
}

impl std::fmt::Debug for WatchHost {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WatchHost").finish_non_exhaustive()
    }
}

impl WatchHost {
    pub fn install(
        sessions: Arc<SessionManager>,
        client_roots: RootCertStore,
        chain: Vec<CertificateDer<'static>>,
        key: PrivateKeyDer<'static>,
    ) -> io::Result<Self> {
        let crypto = Arc::new(ring::default_provider());
        // TLS authenticates a host across restarts. This fresh identifier binds
        // grants to this installation of the live session manager on that host.
        let random = crypto.secure_random;
        let instance = random_id(random)?;
        let verifier = WebPkiClientVerifier::builder_with_provider(
            Arc::new(client_roots),
            Arc::clone(&crypto),
        )
        .build()
        .map_err(io::Error::other)?;
        let mut tls = ServerConfig::builder_with_provider(crypto)
            .with_protocol_versions(&[&TLS13])
            .map_err(io::Error::other)?
            .with_client_cert_verifier(verifier)
            .with_single_cert(chain, key)
            .map_err(io::Error::other)?;
        tls.alpn_protocols = [
            LEASE_SCREEN_PROTOCOL,
            LEASE_PROTOCOL,
            SCREEN_PROTOCOL,
            PROTOCOL,
        ]
        .map(<[u8]>::to_vec)
        .into();
        tls.send_tls13_tickets = 0;
        let rights = Arc::new(Rights::default());
        sessions
            .set_device_authorizer(rights.clone())
            .map_err(|_| {
                io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "session authorizer already installed",
                )
            })?;
        Ok(Self {
            tls: TlsAcceptor::from(Arc::new(tls)),
            rights,
            sessions,
            capacity: Arc::new(Semaphore::new(32)),
            instance,
            random,
            idle_timeout: IDLE_TIMEOUT,
        })
    }

    /// Resolve the current session on this host for the trusted invitation issuer.
    /// The returned target can be recorded before the recipient enrolls or redeems.
    pub fn target(&self, session: SessionId) -> io::Result<WatchTarget> {
        self.sessions.meta(session).map_err(|_| denied())?;
        Ok(WatchTarget {
            instance: self.instance,
            session,
        })
    }

    /// A trusted host action permits this exact leaf to watch one live session.
    pub fn allow(&self, peer: &CertificateDer<'_>, session: SessionId) -> io::Result<WatchTarget> {
        let target = self.target(session)?;
        self.rights.allow(peer.as_ref(), session);
        Ok(target)
    }

    /// Called by the trusted host after the invitation issuer authorizes the
    /// enrolled leaf. The deadline is absolute and cannot be extended on reconnect.
    pub fn allow_until(
        &self,
        peer: &CertificateDer<'_>,
        target: WatchTarget,
        expires_at: SystemTime,
    ) -> io::Result<WatchLease> {
        if self.target(target.session)? != target {
            return Err(denied());
        }
        let lease = WatchLease {
            target,
            id: random_id(self.random)?,
        };
        self.rights.allow_until(peer.as_ref(), lease, expires_at)?;
        Ok(lease)
    }

    /// Remove one invitation and wait for its sockets, including idle ones.
    pub async fn revoke_lease(&self, lease: WatchLease) {
        if lease.target.instance == self.instance {
            self.rights.revoke(Revocation::Lease(lease)).await;
        }
    }

    /// Remove every grant for this device and wait for its old sockets to drop.
    pub async fn revoke(&self, peer: &CertificateDer<'_>) {
        self.rights.revoke(Revocation::Device(peer.as_ref())).await;
    }

    pub async fn serve(&self, socket: TcpStream) -> io::Result<()> {
        let _slot = self
            .capacity
            .try_acquire()
            .map_err(|_| io::Error::new(io::ErrorKind::WouldBlock, "watch capacity reached"))?;
        let (socket, session, screen, lease_id) = timeout(HELLO_TIMEOUT, async {
            let mut socket = self.tls.accept(socket).await?;
            let (screen, leased) = match socket.get_ref().1.alpn_protocol() {
                Some(LEASE_SCREEN_PROTOCOL) => (true, true),
                Some(LEASE_PROTOCOL) => (false, true),
                Some(SCREEN_PROTOCOL) => (true, false),
                Some(PROTOCOL) => (false, false),
                _ => return Err(denied()),
            };
            let mut instance = [0; 16];
            socket.read_exact(&mut instance).await?;
            if instance != self.instance {
                return Err(denied());
            }
            let session = SessionId::new(socket.read_u64().await?);
            let lease_id = if leased {
                let mut id = [0; 16];
                socket.read_exact(&mut id).await?;
                Some(id)
            } else {
                None
            };
            Ok((socket, session, screen, lease_id))
        })
        .await??;
        let peer = socket
            .get_ref()
            .1
            .peer_certificates()
            .and_then(|certs| certs.first())
            .ok_or_else(denied)?;
        let mut binding = self.rights.bind(peer.as_ref(), session, lease_id)?;
        let connection = binding.id;
        // Drop the socket before the binding's revocation receiver, including
        // on external task cancellation and on a denied or failed attachment.
        let mut socket = socket;
        let (mut input, output) = tokio::io::split(&mut socket);
        let mut output = GrantedWriter {
            output,
            rights: &self.rights,
            connection,
            session,
        };
        let mut unexpected = [0];
        tokio::select! {
            biased;
            _ = binding.ended() => Err(denied()),
            received = input.read(&mut unexpected) => match received? {
                0 => Ok(()),
                _ => Err(io::Error::new(io::ErrorKind::InvalidData, "watch accepts no further requests")),
            },
            result = async {
                if screen {
                    return screen::serve(&self.sessions, connection, session, output, self.idle_timeout).await;
                }
                let (tail, mut view) = self.sessions.attach_authorized_device(connection, session).map_err(|_| denied())?;
                timeout(self.idle_timeout, frame(&mut output, &tail)).await??;
                loop {
                    let bytes = timeout(self.idle_timeout, view.next_output()).await?.map_err(io::Error::other)?;
                    for chunk in bytes.chunks(RECENT_OUTPUT) {
                        timeout(self.idle_timeout, frame(&mut output, chunk)).await??;
                    }
                }
            } => result,
        }
    }
}

/// A socket can become writable while its grant is being revoked. Each
/// nonblocking poll and revocation must agree on which happened first.
struct GrantedWriter<'a, W> {
    output: W,
    rights: &'a Rights,
    connection: u64,
    session: SessionId,
}

impl<W: AsyncWrite + Unpin> GrantedWriter<'_, W> {
    fn poll_granted<T>(
        &mut self,
        poll: impl FnOnce(std::pin::Pin<&mut W>) -> std::task::Poll<io::Result<T>>,
    ) -> std::task::Poll<io::Result<T>> {
        self.rights
            .with_grant(self.connection, self.session, || {
                poll(std::pin::Pin::new(&mut self.output))
            })
            .unwrap_or_else(|| std::task::Poll::Ready(Err(denied())))
    }
}

impl<W: AsyncWrite + Unpin> AsyncWrite for GrantedWriter<'_, W> {
    fn poll_write(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        bytes: &[u8],
    ) -> std::task::Poll<io::Result<usize>> {
        self.poll_granted(|out| out.poll_write(cx, bytes))
    }

    fn poll_flush(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<io::Result<()>> {
        self.poll_granted(|out| out.poll_flush(cx))
    }

    fn poll_shutdown(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<io::Result<()>> {
        self.poll_granted(|out| out.poll_shutdown(cx))
    }
}

async fn frame(writer: &mut (impl AsyncWrite + Unpin), bytes: &[u8]) -> io::Result<()> {
    let len = u32::try_from(bytes.len()).map_err(io::Error::other)?;
    writer.write_u32(len).await?;
    writer.write_all(bytes).await?;
    writer.flush().await
}

async fn read_frame(reader: &mut (impl AsyncRead + Unpin)) -> io::Result<Vec<u8>> {
    let len = reader.read_u32().await? as usize;
    if len > RECENT_OUTPUT {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "oversized watch frame",
        ));
    }
    let mut bytes = vec![0; len];
    reader.read_exact(&mut bytes).await?;
    Ok(bytes)
}

/// The client verifies the host certificate and DNS name and proves possession
/// of its own certificate's key. The returned connection has no input methods.
pub struct WatchOutput(tokio_rustls::client::TlsStream<TcpStream>);

impl std::fmt::Debug for WatchOutput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WatchOutput").finish_non_exhaustive()
    }
}

impl WatchOutput {
    pub async fn connect(
        socket: TcpStream,
        host: ServerName<'static>,
        host_roots: RootCertStore,
        chain: Vec<CertificateDer<'static>>,
        key: PrivateKeyDer<'static>,
        target: WatchTarget,
    ) -> io::Result<(Vec<u8>, Self)> {
        Self::open(connect(
            socket,
            host,
            host_roots,
            chain,
            key,
            target,
            (PROTOCOL, None),
        ))
        .await
    }

    /// Attach using the specific invitation even if this device holds other grants.
    pub async fn connect_lease(
        socket: TcpStream,
        host: ServerName<'static>,
        host_roots: RootCertStore,
        chain: Vec<CertificateDer<'static>>,
        key: PrivateKeyDer<'static>,
        lease: WatchLease,
    ) -> io::Result<(Vec<u8>, Self)> {
        Self::open(connect(
            socket,
            host,
            host_roots,
            chain,
            key,
            lease.target,
            (LEASE_PROTOCOL, Some(lease.id)),
        ))
        .await
    }

    async fn open(
        handshake: impl Future<Output = io::Result<tokio_rustls::client::TlsStream<TcpStream>>>,
    ) -> io::Result<(Vec<u8>, Self)> {
        timeout(HELLO_TIMEOUT, async {
            let mut stream = handshake.await?;
            let tail = read_frame(&mut stream).await?;
            Ok((tail, Self(stream)))
        })
        .await?
    }

    /// Cancelling a partially read frame requires dropping and reconnecting this view.
    pub async fn next_chunk(&mut self) -> io::Result<Vec<u8>> {
        read_frame(&mut self.0).await
    }
}

async fn connect(
    socket: TcpStream,
    host: ServerName<'static>,
    host_roots: RootCertStore,
    chain: Vec<CertificateDer<'static>>,
    key: PrivateKeyDer<'static>,
    target: WatchTarget,
    (protocol, lease_id): (&[u8], Option<[u8; 16]>),
) -> io::Result<tokio_rustls::client::TlsStream<TcpStream>> {
    let mut tls = ClientConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_protocol_versions(&[&TLS13])
        .map_err(io::Error::other)?
        .with_root_certificates(host_roots)
        .with_client_auth_cert(chain, key)
        .map_err(io::Error::other)?;
    tls.alpn_protocols = vec![protocol.to_vec()];
    let mut stream = TlsConnector::from(Arc::new(tls))
        .connect(host, socket)
        .await?;
    if stream.get_ref().1.alpn_protocol() != Some(protocol) {
        return Err(denied());
    }
    stream.write_all(&target.instance).await?;
    stream.write_u64(target.session.get()).await?;
    if let Some(id) = lease_id {
        stream.write_all(&id).await?;
    }
    stream.flush().await?;
    Ok(stream)
}

#[cfg(test)]
mod tests;
