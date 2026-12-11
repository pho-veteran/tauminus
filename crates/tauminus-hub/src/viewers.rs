// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Authenticated invitation control plane. Terminal bytes travel over the host watch connection.

use crate::viewer::{Action, Request, Response};
use http_body_util::{BodyExt as _, Full, Limited};
use hyper::{
    Method, Request as HttpRequest, Response as HttpResponse, StatusCode,
    body::{Bytes, Incoming},
    header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE},
    http::uri::PathAndQuery,
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{fmt::Write as _, io, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};
use tokio_rustls::TlsAcceptor;

mod enrollment;
mod identity;
mod logs;
mod membership;
mod store;

const LIMIT: Duration = Duration::from_secs(8);
// One request per connection. Bound its lifetime through the last response write.
const CONNECTION_LIMIT: Duration = Duration::from_secs(45);
static INVITATION_WORK: Semaphore = Semaphore::const_new(16);
static LOG_WORK: Semaphore = Semaphore::const_new(4);
#[derive(Clone, Copy)]
enum Route {
    Invitations,
    Logs(crate::team_logs::Action),
}
impl Route {
    fn scope(self) -> &'static str {
        match self {
            Self::Invitations => "tauminus.viewer",
            Self::Logs(crate::team_logs::Action::View) => "tauminus.logs.view",
            Self::Logs(crate::team_logs::Action::Export) => "tauminus.logs.export",
        }
    }
}
type Reply = HttpResponse<Full<Bytes>>;
type LogTransfer = std::sync::OnceLock<Arc<tokio::sync::SemaphorePermit<'static>>>;

struct Actor {
    subject: String,
    audience: String,
    until: i64,
    leaf: Vec<u8>,
}
#[derive(Debug)]
enum Error {
    Invalid,
    Unauthenticated,
    Denied,
    Capacity,
    Refreshing,
    Unavailable,
}
impl From<postgres::Error> for Error {
    fn from(_: postgres::Error) -> Self {
        Self::Unavailable
    }
}
fn hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(s, "{b:02x}");
    }
    s
}
fn reply(code: StatusCode, data: Vec<u8>) -> Reply {
    HttpResponse::builder()
        .status(code)
        .header(CACHE_CONTROL, "no-store")
        .header(CONTENT_TYPE, "application/json")
        .body(Full::new(Bytes::from(data)))
        .expect("static HTTP headers")
}
async fn receive(
    req: HttpRequest<Incoming>,
    leaf: Vec<u8>,
    auth: Arc<identity::Authority>,
    transfer: &LogTransfer,
) -> Result<Reply, Error> {
    if req.method() != Method::POST {
        return Ok(reply(StatusCode::NOT_FOUND, Vec::new()));
    }
    let route = match req.uri().path_and_query().map(PathAndQuery::as_str) {
        Some("/v1/viewer-invitations") => Route::Invitations,
        Some("/v1/team-logs/view") => Route::Logs(crate::team_logs::Action::View),
        Some("/v1/team-logs/export") => Route::Logs(crate::team_logs::Action::Export),
        _ => return Ok(reply(StatusCode::NOT_FOUND, Vec::new())),
    };
    let mut headers = req.headers().get_all(AUTHORIZATION).iter();
    let token = headers
        .next()
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .filter(|s| !s.is_empty() && s.len() <= 8192 && !s.bytes().any(|b| b.is_ascii_whitespace()))
        .ok_or(Error::Unauthenticated)?;
    if headers.next().is_some() {
        return Err(Error::Unauthenticated);
    }
    // Reserve only four slots for encrypted log releases. The permit travels
    // with the database worker even if its HTTP caller disconnects.
    let permit = match route {
        Route::Invitations => &INVITATION_WORK,
        Route::Logs(_) => &LOG_WORK,
    }
    .try_acquire()
    .map_err(|_| Error::Capacity)?;
    let permit = Arc::new(permit);
    if matches!(route, Route::Logs(_)) {
        transfer
            .set(Arc::clone(&permit))
            .map_err(|_| Error::Unavailable)?;
    }
    let actor = auth.resolve(token, leaf, route.scope()).await?;
    let body = timeout(LIMIT, Limited::new(req.into_body(), 8192).collect())
        .await
        .map_err(|_| Error::Invalid)?
        .map_err(|_| Error::Invalid)?;
    let bytes = body.to_bytes();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match route {
            Route::Invitations => {
                let input = serde_json::from_slice(&bytes).map_err(|_| Error::Invalid)?;
                let result = store::execute(&actor, &input)?;
                Ok(reply(
                    StatusCode::OK,
                    serde_json::to_vec(&result).map_err(|_| Error::Unavailable)?,
                ))
            }
            Route::Logs(action) => {
                let request = serde_json::from_slice(&bytes).map_err(|_| Error::Invalid)?;
                let envelope = logs::release(&actor, &request, action)?;
                let mut response = reply(StatusCode::OK, envelope);
                response.headers_mut().insert(
                    CONTENT_TYPE,
                    hyper::header::HeaderValue::from_static("application/octet-stream"),
                );
                Ok(response)
            }
        }
    })
    .await
    .map_err(|_| Error::Unavailable)?
}

pub(super) fn serve(address: &str) -> Result<(), Box<dyn std::error::Error>> {
    let address: SocketAddr = address.parse()?;
    let tls = identity::tls()?;
    let auth = Arc::new(identity::Authority::load()?);
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(listen(address, tls, auth))
}
async fn listen(
    address: SocketAddr,
    tls: TlsAcceptor,
    auth: Arc<identity::Authority>,
) -> Result<(), Box<dyn std::error::Error>> {
    use io::Write as _;
    let listener = TcpListener::bind(address).await?;
    writeln!(io::stdout().lock(), "{}", listener.local_addr()?)?;
    io::stdout().flush()?;
    let capacity = Arc::new(Semaphore::new(16));
    loop {
        let permit = Arc::clone(&capacity).acquire_owned().await?;
        let (socket, _) = listener.accept().await?;
        let tls = tls.clone();
        let auth = Arc::clone(&auth);
        tokio::spawn(async move {
            let _permit = permit;
            let Ok(Ok(stream)) = timeout(LIMIT, tls.accept(socket)).await else {
                return;
            };
            let Some(leaf) = stream
                .get_ref()
                .1
                .peer_certificates()
                .and_then(|c| c.first())
                .filter(|c| !c.is_empty() && c.len() <= 16384)
                .map(|c| c.as_ref().to_vec())
            else {
                return;
            };
            // Keep a log slot until the response is fully written or timed out,
            // and until any uncancellable database worker also finishes.
            let transfer = Arc::new(LogTransfer::new());
            let request_transfer = Arc::clone(&transfer);
            let connection = http1::Builder::new()
                .keep_alive(false)
                .timer(TokioTimer::new())
                .header_read_timeout(LIMIT)
                .serve_connection(
                    TokioIo::new(stream),
                    service_fn(move |req| {
                        let leaf = leaf.clone();
                        let auth = Arc::clone(&auth);
                        let transfer = Arc::clone(&request_transfer);
                        async move {
                            Ok::<_, std::convert::Infallible>(
                                receive(req, leaf, auth, &transfer)
                                    .await
                                    .unwrap_or_else(|e| {
                                        let mut response = reply(
                                            match e {
                                                Error::Invalid => StatusCode::BAD_REQUEST,
                                                Error::Unauthenticated => StatusCode::UNAUTHORIZED,
                                                Error::Denied => StatusCode::FORBIDDEN,
                                                Error::Capacity => StatusCode::TOO_MANY_REQUESTS,
                                                Error::Refreshing | Error::Unavailable => {
                                                    StatusCode::SERVICE_UNAVAILABLE
                                                }
                                            },
                                            Vec::new(),
                                        );
                                        if matches!(e, Error::Refreshing) {
                                            response.headers_mut().insert(
                                                hyper::header::RETRY_AFTER,
                                                hyper::header::HeaderValue::from_static("1"),
                                            );
                                        }
                                        response
                                    }),
                            )
                        }
                    }),
                );
            let _ = timeout(CONNECTION_LIMIT, connection).await;
            drop(transfer);
        });
    }
}
