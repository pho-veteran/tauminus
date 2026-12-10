// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The profile contains public enrollment data. TLS private keys, access tokens and
//! device authorization codes stay on the native side of the desktop process.

use reqwest::{Client, Url, redirect};
use serde::{Deserialize, de::DeserializeOwned};
use std::{collections::BTreeMap, path::Path, sync::Arc, time::Duration};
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
    #[serde(default)]
    peers: BTreeMap<String, String>,
}

pub struct ViewerClient {
    profile: Profile,
    hub: Client,
    login: Client,
}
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
        Ok(Self {
            profile: p,
            hub: http(directory, "hub-ca.pem", true)?,
            login: http(directory, "issuer-ca.pem", false)?,
        })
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
    pub async fn request(&self, token: &str, action: Action) -> Result<Response, Failure> {
        let body = Request {
            vault: self.profile.vault.clone(),
            device: self.profile.device.clone(),
            binding: self.profile.binding.clone(),
            action,
        };
        let r = self
            .hub
            .post(&self.profile.hub)
            .bearer_auth(token)
            .json(&body)
            .send()
            .await
            .map_err(|_| NETWORK)?;
        match r.status().as_u16() {
            200 => decode(r).await,
            401 => Err("Your team sign-in expired"),
            403 => Err(DENIED),
            429 => Err("This team vault has too many active viewer invitations"),
            _ => Err(NETWORK),
        }
    }
}
