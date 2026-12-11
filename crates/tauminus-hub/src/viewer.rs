// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The profile contains public enrollment data. TLS private keys, access tokens and
//! device authorization codes stay on the native side of the desktop process.

use reqwest::{Client, Url, redirect};
use serde::{Deserialize, de::DeserializeOwned};
use std::{collections::BTreeMap, path::Path, sync::Arc, time::Duration};
use tauminus_team::{DeviceId, Invite, Log, VaultId};
use tokio_rustls::rustls::{
    ClientConfig, RootCertStore,
    crypto::ring::default_provider,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject as _},
};

mod wire;
pub use wire::{Action, Request, Response, Target};

type Failure = &'static str;
const INVALID: &str = "The team viewer profile is incomplete or invalid";
const NETWORK: &str = "Could not authenticate the team service";
const DENIED: &str =
    "The invitation is unavailable or this account and device no longer have access";

/// An issuance request can be retried after an unconfirmed transport result.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestError {
    Unconfirmed,
    SignIn,
    Denied,
    Quota,
}

impl From<RequestError> for &'static str {
    fn from(error: RequestError) -> Self {
        match error {
            RequestError::Unconfirmed => NETWORK,
            RequestError::SignIn => "Your team sign-in expired",
            RequestError::Denied => DENIED,
            RequestError::Quota => "This team vault has too many recent viewer invitations",
        }
    }
}

/// Identify one issuance intent for the Hub's bounded retry window.
pub fn issue_request_id(retry_until: i64) -> Result<String, Failure> {
    let nonce: [u8; 16] = ring::rand::generate(&ring::rand::SystemRandom::new())
        .map_err(|_| "Could not generate an invitation request ID")?
        .expose();
    Ok(format!(
        "{retry_until:016x}{:032x}",
        u128::from_be_bytes(nonce)
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    hub: String,
    vault: String,
    device: String,
    binding: String,
    device_authorization_endpoint: String,
    token_endpoint: String,
    client_id: String,
    audience: String,
    checkpoint: Checkpoint,
    #[serde(default)]
    peers: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    first: String,
    seq: u64,
    head: String,
}

#[expect(
    missing_debug_implementations,
    reason = "the transport contains a device private key"
)]
pub struct ViewerClient {
    membership: Log,
    profile: Profile,
    hub: Client,
    login: Client,
}
#[expect(
    missing_debug_implementations,
    reason = "the OAuth device code is a secret"
)]
pub struct Login {
    pub verification_uri: String,
    pub user_code: String,
    pub(crate) device_code: String,
    pub interval: Duration,
    pub expires_in: Duration,
}
#[derive(Deserialize)]
struct DeviceReply {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: Option<u64>,
}
#[derive(Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    token_type: Option<String>,
    error: Option<String>,
}
#[expect(
    missing_debug_implementations,
    reason = "a completed poll contains the bearer token"
)]
pub enum LoginPoll {
    Pending,
    SlowDown,
    Complete(String),
}

fn https(text: &str) -> Result<Url, Failure> {
    let u = Url::parse(text).map_err(|_| INVALID)?;
    if u.scheme() != "https"
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.fragment().is_some()
        || u.query().is_some()
    {
        return Err(INVALID);
    }
    Ok(u)
}
fn word(s: &str, n: usize) -> bool {
    !s.is_empty() && s.len() <= n && !s.chars().any(char::is_control)
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n * 2 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn certificates(path: &Path) -> Result<Vec<CertificateDer<'static>>, Failure> {
    let certs = CertificateDer::pem_file_iter(path)
        .map_err(|_| INVALID)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| INVALID)?;
    if certs.is_empty() {
        return Err(INVALID);
    }
    Ok(certs)
}
fn http(dir: &Path, ca: &str, device: bool) -> Result<Client, Failure> {
    let mut roots = RootCertStore::empty();
    for cert in certificates(&dir.join(ca))? {
        roots.add(cert).map_err(|_| INVALID)?;
    }
    let builder = ClientConfig::builder_with_provider(Arc::new(default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|_| INVALID)?
        .with_root_certificates(roots);
    let tls = if device {
        builder
            .with_client_auth_cert(
                certificates(&dir.join("device-cert.pem"))?,
                PrivateKeyDer::from_pem_file(dir.join("device-key.pem")).map_err(|_| INVALID)?,
            )
            .map_err(|_| INVALID)?
    } else {
        builder.with_no_client_auth()
    };
    Client::builder()
        .tls_backend_preconfigured(tls)
        .https_only(true)
        .redirect(redirect::Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| INVALID)
}
async fn decode<T: DeserializeOwned>(mut r: reqwest::Response) -> Result<T, Failure> {
    let mut bytes = Vec::new();
    while let Some(part) = r.chunk().await.map_err(|_| NETWORK)? {
        if part.len() > 48 * 1024 - bytes.len() {
            return Err(NETWORK);
        }
        bytes.extend_from_slice(&part);
    }
    serde_json::from_slice(&bytes).map_err(|_| NETWORK)
}

fn bytes<const N: usize>(s: &str) -> Result<[u8; N], Failure> {
    if !hex(s, N) {
        return Err(INVALID);
    }
    let mut out = [0; N];
    for (byte, digits) in out.iter_mut().zip(s.as_bytes().as_chunks::<2>().0) {
        *byte = u8::from_str_radix(std::str::from_utf8(digits).map_err(|_| INVALID)?, 16)
            .map_err(|_| INVALID)?;
    }
    Ok(out)
}

fn verify_recipient(
    log: &Log,
    viewer: DeviceId,
    audience: &str,
    leaf: &[u8],
    binding: &[u8; 64],
) -> Result<(), Failure> {
    let seq = log.head().0;
    let card = log.device_at(viewer, seq).ok_or(DENIED)?;
    log.role_at(&card.user, seq).ok_or(DENIED)?;
    let hash = ring::digest::digest(&ring::digest::SHA256, leaf);
    card.verify_viewer_certificate(
        audience,
        log.vault(),
        hash.as_ref().try_into().map_err(|_| DENIED)?,
        binding,
    )
    .map_err(|_| DENIED)
}

impl ViewerClient {
    pub fn load(directory: &Path) -> Result<Self, Failure> {
        let doc = std::fs::read(directory.join("profile.json")).map_err(|_| INVALID)?;
        if doc.len() > 32768 {
            return Err(INVALID);
        }
        let p: Profile = serde_json::from_slice(&doc).map_err(|_| INVALID)?;
        let endpoint = https(&p.hub)?;
        if endpoint.path() != "/v1/viewer-invitations"
            || !hex(&p.vault, 16)
            || !hex(&p.device, 16)
            || !hex(&p.binding, 64)
            || !word(&p.audience, 4096)
            || !word(&p.client_id, 256)
            || p.peers.len() > 128
        {
            return Err(INVALID);
        }
        https(&p.device_authorization_endpoint)?;
        https(&p.token_endpoint)?;
        for (device, address) in &p.peers {
            let peer = https(address)?;
            if !hex(device, 16) || peer.path() != "/" {
                return Err(INVALID);
            }
        }
        let checkpoint = Invite {
            first: bytes(&p.checkpoint.first)?,
            seq: p.checkpoint.seq,
            head: bytes(&p.checkpoint.head)?,
        };
        let history = std::fs::File::open(directory.join("membership.bin")).map_err(|_| INVALID)?;
        let membership =
            crate::membership::read_verified(std::io::BufReader::new(history), &checkpoint)
                .map_err(|_| INVALID)?;
        if membership.vault() != VaultId(bytes(&p.vault)?)
            || membership
                .device_at(DeviceId(bytes(&p.device)?), membership.head().0)
                .is_none()
        {
            return Err(INVALID);
        }
        Ok(Self {
            membership,
            profile: p,
            hub: http(directory, "hub-ca.pem", true)?,
            login: http(directory, "issuer-ca.pem", false)?,
        })
    }
    pub fn check_invitee(&self, viewer: &str) -> Result<(), Failure> {
        let device = DeviceId(bytes(&self.profile.device)?);
        self.membership
            .check_use(device, false)
            .map_err(|_| DENIED)?;
        let seq = self.membership.head().0;
        let owner = self.membership.device_at(device, seq).ok_or(DENIED)?;
        let peer = self
            .membership
            .device_at(DeviceId(bytes(viewer)?), seq)
            .ok_or("Refresh this device’s verified team membership before inviting this viewer")?;
        self.membership.role_at(&peer.user, seq).ok_or(DENIED)?;
        if owner.user == peer.user {
            return Err(DENIED);
        }
        Ok(())
    }

    /// Check the selected device against the signed history held on this owner, independently of the Hub.
    pub fn check_viewer_leaf(
        &self,
        viewer: &str,
        certificate: &[u8],
        signature: &str,
    ) -> Result<(), Failure> {
        verify_recipient(
            &self.membership,
            DeviceId(bytes(viewer)?),
            &self.profile.audience,
            certificate,
            &bytes(signature)?,
        )
    }
    pub fn device_id(&self) -> &str {
        &self.profile.device
    }
    pub fn peer_address(&self, owner: &str) -> Result<Url, Failure> {
        self.profile
            .peers
            .get(owner)
            .ok_or("The issuing device has no trusted watch endpoint in this profile")
            .and_then(|s| https(s))
    }
    pub async fn begin_sign_in(&self) -> Result<Login, Failure> {
        let form = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", &self.profile.client_id)
            .append_pair("scope", "openid tauminus.viewer")
            .finish();
        let r = self
            .login
            .post(&self.profile.device_authorization_endpoint)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await
            .map_err(|_| NETWORK)?
            .error_for_status()
            .map_err(|_| NETWORK)?;
        let d: DeviceReply = decode(r).await?;
        https(&d.verification_uri)?;
        if !word(&d.user_code, 64)
            || !word(&d.device_code, 4096)
            || !(1..=1800).contains(&d.expires_in)
        {
            return Err(NETWORK);
        }
        Ok(Login {
            verification_uri: d.verification_uri,
            user_code: d.user_code,
            device_code: d.device_code,
            interval: Duration::from_secs(d.interval.unwrap_or(5).max(1).min(d.expires_in)),
            expires_in: Duration::from_secs(d.expires_in),
        })
    }
    pub async fn poll_sign_in(&self, login: &Login) -> Result<LoginPoll, Failure> {
        let form = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", &self.profile.client_id)
            .append_pair("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
            .append_pair("device_code", &login.device_code)
            .finish();
        let r = self
            .login
            .post(&self.profile.token_endpoint)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await
            .map_err(|_| NETWORK)?;
        let success = r.status().is_success();
        let t: TokenReply = decode(r).await?;
        match (success, t.error.as_deref()) {
            (false, Some("authorization_pending")) => Ok(LoginPoll::Pending),
            (false, Some("slow_down")) => Ok(LoginPoll::SlowDown),
            (true, None)
                if t.token_type
                    .is_some_and(|s| s.eq_ignore_ascii_case("bearer")) =>
            {
                t.access_token
                    .filter(|s| word(s, 8192) && !s.bytes().any(|b| b.is_ascii_whitespace()))
                    .map(LoginPoll::Complete)
                    .ok_or(NETWORK)
            }
            _ => Err("Team sign-in was refused or the code expired"),
        }
    }
    pub async fn request(&self, token: &str, action: Action) -> Result<Response, RequestError> {
        let body = Request {
            vault: self.profile.vault.clone(),
            device: self.profile.device.clone(),
            binding: self.profile.binding.clone(),
            action,
        };
        // Reauthenticate on every attempt. Both an active checkpoint refresh
        // and an ambiguous issuance reply share the original request timeout.
        tokio::time::timeout(Duration::from_secs(8), async {
            for attempt in 0..=2 {
                let reply = self
                    .hub
                    .post(&self.profile.hub)
                    .bearer_auth(token)
                    .json(&body)
                    .send()
                    .await;
                let outcome = if let Ok(response) = reply {
                    let status = response.status().as_u16();
                    let retry = response
                        .headers()
                        .get(reqwest::header::RETRY_AFTER)
                        .and_then(|value| value.to_str().ok());
                    if retry_active_poll(&body.action, status, retry, attempt) {
                        drop(response);
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        continue;
                    }
                    match status {
                        200 => decode(response)
                            .await
                            .map_err(|_| RequestError::Unconfirmed),
                        400 | 403 => Err(RequestError::Denied),
                        401 => Err(RequestError::SignIn),
                        429 => Err(RequestError::Quota),
                        _ => Err(RequestError::Unconfirmed),
                    }
                } else {
                    Err(RequestError::Unconfirmed)
                };
                if attempt == 0
                    && matches!(body.action, Action::Issue { .. })
                    && matches!(outcome, Err(RequestError::Unconfirmed))
                {
                    continue;
                }
                return outcome;
            }
            Err(RequestError::Unconfirmed)
        })
        .await
        .map_err(|_| RequestError::Unconfirmed)?
    }
}

fn retry_active_poll(action: &Action, status: u16, retry_after: Option<&str>, attempt: u8) -> bool {
    attempt < 2
        && status == 503
        && retry_after == Some("1")
        && matches!(action, Action::Host { .. } | Action::Redeem { .. })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauminus_team::{DeviceKeys, Keyring, Role, UserId};
    #[test]
    fn an_active_peer_retries_a_busy_checkpoint_but_never_an_authorization_refusal() {
        let poll = Action::Redeem {
            invitation: "ab".repeat(32),
        };
        assert!(retry_active_poll(&poll, 503, Some("1"), 0));
        assert!(retry_active_poll(&poll, 503, Some("1"), 1));
        assert!(!retry_active_poll(&poll, 503, Some("1"), 2));
        assert!(!retry_active_poll(&poll, 503, None, 0));
        assert!(!retry_active_poll(&poll, 403, Some("1"), 0));
        assert!(!retry_active_poll(&poll, 401, Some("1"), 0));
        let issue = Action::Issue {
            request_id: issue_request_id(120).unwrap(),
            viewer: String::new(),
            instance: String::new(),
            session: 1,
            lifetime: 60,
        };
        assert!(!retry_active_poll(&issue, 503, Some("1"), 0));
    }

    #[test]
    fn issue_ids_bind_a_signed_big_endian_deadline_to_a_fresh_nonce() {
        let deadline = 1_800_000_120_i64;
        let id = bytes::<24>(&issue_request_id(deadline).unwrap()).unwrap();
        assert_eq!(id[..8], deadline.to_be_bytes());
        let next = bytes::<24>(&issue_request_id(deadline).unwrap()).unwrap();
        assert_ne!(id[8..], next[8..]);
    }

    #[test]
    fn the_issuing_device_checks_the_selected_members_certificate_itself() {
        let device = |name: &str| DeviceKeys::generate(UserId::new(name).unwrap()).unwrap();
        let owner = device("owner");
        let viewer = device("viewer");
        let vault = VaultId::random().unwrap();
        let (mut log, _) = Log::create(vault, &owner).unwrap();
        let keyring = Keyring::open(&log, &owner).unwrap();
        let enrollment = log
            .add_member(&owner, &keyring, viewer.card(), Role::View, false)
            .unwrap();
        log.extend([&enrollment]).unwrap();
        let leaf = b"enrolled viewer certificate";
        let digest = ring::digest::digest(&ring::digest::SHA256, leaf);
        let signed =
            viewer.bind_viewer_certificate("team", vault, digest.as_ref().try_into().unwrap());
        assert!(verify_recipient(&log, viewer.id(), "team", leaf, &signed).is_ok());
        assert!(
            verify_recipient(
                &log,
                viewer.id(),
                "team",
                b"another trusted certificate",
                &signed
            )
            .is_err()
        );
        assert!(verify_recipient(&log, owner.id(), "team", leaf, &signed).is_err());
        assert!(verify_recipient(&log, viewer.id(), "other hub", leaf, &signed).is_err());
    }
}
