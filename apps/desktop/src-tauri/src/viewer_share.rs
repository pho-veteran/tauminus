// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Team sign-in and watch control stay in the native process. A host transport
//! must be installed on the same session manager before a share can be issued.

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::Serialize;
use specta::Type;
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauminus_app::{SessionManager, ports::BoxFuture};
use tauminus_hub::viewer::{Action, Login, LoginPoll, Response, Target, ViewerClient};
use tauri::{State, ipc::Channel};
use tokio::{
    sync::{Mutex as AsyncMutex, oneshot, watch},
    time::{Instant, sleep},
};
use zeroize::Zeroizing;

type Result<T> = std::result::Result<T, &'static str>;
const NO_HOST: &str = "This build has no authenticated host viewer transport";
const NO_PROFILE: &str = "Set up an enrolled team device before sharing";
const SIGN_IN: &str = "Sign in to your team to use this invitation";
const DENIED: &str = "This invitation is unavailable or expired";
const POLL: Duration = Duration::from_secs(2);
const CAPACITY: usize = 16;
type Ticket = String;

pub(crate) trait ViewerTransport: Send + Sync {
    fn target(&self, session: u64) -> Result<Target>;
    fn allow(&self, leaf: &[u8], target: &Target, until: SystemTime) -> Result<[u8; 16]>;
    fn revoke<'a>(&'a self, target: &'a Target, lease: [u8; 16]) -> BoxFuture<'a, ()>;
    fn watch<'a>(
        &'a self,
        address: &'a str,
        target: &'a Target,
        lease: [u8; 16],
        output: &'a mut (dyn FnMut(Vec<u8>) -> Result<()> + Send),
        ready: oneshot::Sender<()>,
    ) -> BoxFuture<'a, Result<()>>;
}

#[derive(Serialize, Type, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ViewerFrame {
    Bytes { data: Vec<u8> },
    Ended,
}
#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewerShareStatus {
    configured: bool,
    signed_in: bool,
    can_invite: bool,
    can_watch: bool,
    issued: Option<ViewerInvitation>,
}
#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewerSignIn {
    verification_uri: String,
    user_code: String,
}
#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewerInvitation {
    invitation: String,
    expires_at: i64,
}
#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewerAdmission {
    connected: bool,
}

struct PendingSignIn {
    flow: Login,
    next: Instant,
    deadline: Instant,
}
#[derive(Default)]
struct Account {
    pending: Option<PendingSignIn>,
    token: Option<Arc<Zeroizing<String>>>,
}
struct Active {
    host_session: Option<(u64, i64)>,
    cancel: watch::Sender<bool>,
    done: watch::Receiver<bool>,
}
type Jobs = Arc<Mutex<HashMap<Ticket, Active>>>;
pub(crate) struct Shares {
    client: Option<Arc<ViewerClient>>,
    transport: Option<Arc<dyn ViewerTransport>>,
    account: AsyncMutex<Account>,
    hosts: Jobs,
    views: Jobs,
}
pub(crate) fn install(dir: &Path, _sessions: Arc<SessionManager>) -> Shares {
    let profile = dir.join("team-viewer");
    Shares::new(ViewerClient::load(&profile).ok(), None)
}
impl Shares {
    fn new(client: Option<ViewerClient>, transport: Option<Arc<dyn ViewerTransport>>) -> Self {
        Self {
            client: client.map(Arc::new),
            transport,
            account: AsyncMutex::new(Account::default()),
            hosts: Jobs::default(),
            views: Jobs::default(),
        }
    }
    async fn credentials(&self) -> Result<(Arc<ViewerClient>, Arc<Zeroizing<String>>)> {
        let cli = self.client.clone().ok_or(NO_PROFILE)?;
        let token = self.account.lock().await.token.clone().ok_or(SIGN_IN)?;
        Ok((cli, token))
    }
}
fn valid(s: &str, n: usize) -> bool {
    s.len() == 2 * n && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn handle(s: &str) -> Result<[u8; 16]> {
    if !valid(s, 16) {
        return Err(DENIED);
    }
    let mut h = [0u8; 16];
    for (b, digits) in h.iter_mut().zip(s.as_bytes().chunks_exact(2)) {
        *b = u8::from_str_radix(std::str::from_utf8(digits).map_err(|_| DENIED)?, 16)
            .map_err(|_| DENIED)?;
    }
    Ok(h)
}
fn hex(id: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut s = String::with_capacity(id.len() * 2);
    for b in id {
        let _ = write!(s, "{b:02x}");
    }
    s
}
fn deadline(t: i64) -> Result<SystemTime> {
    UNIX_EPOCH
        .checked_add(Duration::from_secs(u64::try_from(t).map_err(|_| DENIED)?))
        .ok_or(DENIED)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_status(
    s: State<'_, Shares>,
    session: Option<u64>,
) -> Result<ViewerShareStatus> {
    let configured = s.client.is_some();
    let issued = session.and_then(|id| {
        let hosts = s
            .hosts
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        hosts.iter().find_map(|(code, job)| {
            let (host_session, expires_at) = job.host_session?;
            (host_session == id).then(|| ViewerInvitation {
                invitation: code.clone(),
                expires_at,
            })
        })
    });
    Ok(ViewerShareStatus {
        configured,
        signed_in: s.account.lock().await.token.is_some(),
        can_invite: configured
            && session.is_some_and(|id| {
                s.transport
                    .as_ref()
                    .is_some_and(|host| host.target(id).is_ok())
            }),
        can_watch: configured && s.transport.is_some(),
        issued,
    })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_sign_in(s: State<'_, Shares>) -> Result<ViewerSignIn> {
    let client = s.client.as_ref().ok_or(NO_PROFILE)?;
    let mut a = s.account.lock().await;
    let flow = client.begin_sign_in().await?;
    let visible = ViewerSignIn {
        verification_uri: flow.verification_uri.clone(),
        user_code: flow.user_code.clone(),
    };
    a.pending = Some(PendingSignIn {
        next: Instant::now() + flow.interval,
        deadline: Instant::now() + flow.expires_in,
        flow,
    });
    Ok(visible)
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_poll_sign_in(s: State<'_, Shares>) -> Result<bool> {
    let client = s.client.as_ref().ok_or(NO_PROFILE)?;
    let mut a = s.account.lock().await;
    let Some(p) = a.pending.as_mut() else {
        return Ok(a.token.is_some());
    };
    if Instant::now() >= p.deadline {
        a.pending = None;
        return Err("The device sign-in code expired");
    }
    if Instant::now() < p.next {
        return Ok(false);
    }
    p.next = Instant::now() + p.flow.interval;
    match client.poll_sign_in(&p.flow).await? {
        LoginPoll::Pending => Ok(false),
        LoginPoll::SlowDown => {
            p.flow.interval =
                (p.flow.interval + Duration::from_secs(5)).min(Duration::from_secs(60));
            p.next = Instant::now() + p.flow.interval;
            Ok(false)
        }
        LoginPoll::Complete(token) => {
            a.pending = None;
            a.token = Some(Arc::new(Zeroizing::new(token)));
            Ok(true)
        }
    }
}
fn start_job(
    jobs: &Jobs,
    id: &str,
    host_session: Option<(u64, i64)>,
) -> Result<(watch::Receiver<bool>, watch::Sender<bool>)> {
    let mut jobs = jobs
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some((session, _)) = host_session
        && jobs.values().any(|active| {
            active
                .host_session
                .is_some_and(|(current, _)| current == session)
        })
    {
        return Err("This session already has an active viewer invitation");
    }
    if jobs.contains_key(id) || jobs.len() >= CAPACITY {
        return Err("Too many active shares or this invitation is already open");
    }
    let (cancel, rx) = watch::channel(false);
    let (finished, done) = watch::channel(false);
    jobs.insert(
        id.to_owned(),
        Active {
            cancel,
            done,
            host_session,
        },
    );
    Ok((rx, finished))
}
fn finish_job(jobs: &Jobs, id: &str, done: watch::Sender<bool>) {
    jobs.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(id);
    done.send_replace(true);
}
async fn stop_job(jobs: &Jobs, id: &str) {
    let done = jobs
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(id)
        .map(|job| {
            job.cancel.send_replace(true);
            job.done.clone()
        });
    if let Some(mut done) = done {
        let _ = done.wait_for(|finished| *finished).await;
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_issue(
    s: State<'_, Shares>,
    session: u64,
    viewer: String,
    lifetime: u32,
) -> Result<ViewerInvitation> {
    let transport = s.transport.clone().ok_or(NO_HOST)?;
    let target = transport.target(session)?;
    if !valid(&viewer, 16) {
        return Err("Enter the enrolled viewer device ID (32 hex digits)");
    }
    let (hub, token) = s.credentials().await?;
    let Response::Issued {
        invitation,
        expires_at,
    } = hub
        .request(
            token.as_str(),
            Action::Issue {
                viewer,
                instance: target.instance.clone(),
                session: target.session,
                lifetime,
            },
        )
        .await?
    else {
        return Err(DENIED);
    };
    let (mut cancel, done) = match start_job(&s.hosts, &invitation, Some((session, expires_at))) {
        Ok(job) => job,
        Err(e) => {
            let _ = hub
                .request(
                    token.as_str(),
                    Action::Withdraw {
                        invitation: invitation.clone(),
                    },
                )
                .await;
            return Err(e);
        }
    };
    let jobs = Arc::clone(&s.hosts);
    let id = invitation.clone();
    tauri::async_runtime::spawn(async move {
        let mut active = None;
        loop {
            let query = hub.request(
                token.as_str(),
                Action::Host {
                    invitation: id.clone(),
                    target: target.clone(),
                },
            );
            let reply = tokio::select! { biased; _=cancel.changed()=>break, res=query=>res };
            match reply {
                Ok(Response::Pending) if active.is_none() => {}
                Ok(Response::Bound {
                    instance,
                    session,
                    certificate,
                    expires_at,
                }) if instance == target.instance && session == target.session => {
                    if active.is_some_and(|(_, until)| expires_at < until) {
                        break;
                    }
                    if active.is_none() {
                        let Ok(leaf) = STANDARD.decode(certificate) else {
                            break;
                        };
                        let Ok(until) = deadline(expires_at) else {
                            break;
                        };
                        let Ok(lease) = transport.allow(&leaf, &target, until) else {
                            break;
                        };
                        active = Some((lease, expires_at));
                        let ack = hub.request(
                            token.as_str(),
                            Action::Acknowledge {
                                invitation: id.clone(),
                                target: target.clone(),
                                lease: hex(&lease),
                                expires_at,
                            },
                        );
                        if !matches!(
                            tokio::select! {biased; _=cancel.changed()=>break,r=ack=>r},
                            Ok(Response::Acknowledged)
                        ) {
                            break;
                        }
                    }
                }
                _ => break,
            }
            tokio::select! {biased; _=cancel.changed()=>break, _=sleep(POLL)=>{}}
        }
        if let Some((lease, _)) = active {
            transport.revoke(&target, lease).await;
        }
        finish_job(&jobs, &id, done);
    });
    Ok(ViewerInvitation {
        invitation,
        expires_at,
    })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_withdraw(s: State<'_, Shares>, invitation: String) -> Result<()> {
    if !valid(&invitation, 32) {
        return Err(DENIED);
    }
    stop_job(&s.hosts, &invitation).await;
    let (hub, token) = s.credentials().await?;
    match hub
        .request(token.as_str(), Action::Withdraw { invitation })
        .await?
    {
        Response::Withdrawn => Ok(()),
        _ => Err(DENIED),
    }
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_join(
    s: State<'_, Shares>,
    invitation: String,
    frames: Channel<ViewerFrame>,
) -> Result<ViewerAdmission> {
    let transport = s.transport.clone().ok_or(NO_HOST)?;
    if !valid(&invitation, 32) {
        return Err("Enter a viewer invitation (64 hex digits)");
    }
    let (hub, token) = s.credentials().await?;
    let ready = hub
        .request(
            token.as_str(),
            Action::Redeem {
                invitation: invitation.clone(),
            },
        )
        .await?;
    let Response::Ready {
        owner,
        instance,
        session,
        lease,
        expires_at,
    } = ready
    else {
        return match ready {
            Response::Pending => Ok(ViewerAdmission { connected: false }),
            _ => Err(DENIED),
        };
    };
    let until = deadline(expires_at)?
        .duration_since(SystemTime::now())
        .map_err(|_| DENIED)?;
    let lease = handle(&lease)?;
    let address = hub.peer_address(&owner)?.to_string();
    let target = Target { instance, session };
    let (mut cancel, done) = start_job(&s.views, &invitation, None)?;
    let jobs = Arc::clone(&s.views);
    let (ready, connected) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let mut output = |data| frames.send(ViewerFrame::Bytes { data }).map_err(|_| DENIED);
        tokio::select! {biased;
            _=cancel.changed()=>{}, _=sleep(until)=>{},
            _=transport.watch(&address,&target,lease,&mut output,ready)=>{}
        }
        let _ = frames.send(ViewerFrame::Ended);
        finish_job(&jobs, &invitation, done);
    });
    connected
        .await
        .map_err(|_| "The original host did not accept the viewer lease")?;
    Ok(ViewerAdmission { connected: true })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn viewer_share_leave(s: State<'_, Shares>, invitation: String) -> Result<()> {
    stop_job(&s.views, &invitation).await;
    Ok(())
}
