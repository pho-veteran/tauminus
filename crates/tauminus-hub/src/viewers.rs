// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Authenticated invitation control plane. Terminal bytes travel over the host watch connection.

use http_body_util::{BodyExt as _, Full, Limited};
use hyper::{
    Method, Request as HttpRequest, Response as HttpResponse, StatusCode,
    body::{Bytes, Incoming},
    header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{fmt::Write as _, io, net::SocketAddr, sync::Arc, time::Duration};
use tauminus_hub::viewer::{Action, Request, Response};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};
use tokio_rustls::TlsAcceptor;

mod identity;
mod store;

const LIMIT: Duration = Duration::from_secs(8);
const ROUTE: &str = "/v1/viewer-invitations";
type Reply = HttpResponse<Full<Bytes>>;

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
) -> Result<Reply, Error> {
    if req.method() != Method::POST || req.uri().path_and_query().map(|p| p.as_str()) != Some(ROUTE)
    {
        return Ok(reply(StatusCode::NOT_FOUND, Vec::new()));
    }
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
    let actor = auth.resolve(token, leaf).await?;
    let body = timeout(LIMIT, Limited::new(req.into_body(), 8192).collect())
        .await
        .map_err(|_| Error::Invalid)?
        .map_err(|_| Error::Invalid)?;
    let input = serde_json::from_slice(&body.to_bytes()).map_err(|_| Error::Invalid)?;
    let result = tokio::task::spawn_blocking(move || store::execute(actor, input))
        .await
        .map_err(|_| Error::Unavailable)??;
    Ok(reply(
        StatusCode::OK,
        serde_json::to_vec(&result).map_err(|_| Error::Unavailable)?,
    ))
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
            let _ = http1::Builder::new()
                .keep_alive(false)
                .timer(TokioTimer::new())
                .header_read_timeout(LIMIT)
                .serve_connection(
                    TokioIo::new(stream),
                    service_fn(move |req| {
                        let leaf = leaf.clone();
                        let auth = Arc::clone(&auth);
                        async move {
                            Ok::<_, std::convert::Infallible>(
                                receive(req, leaf, auth).await.unwrap_or_else(|e| {
                                    reply(
                                        match e {
                                            Error::Invalid => StatusCode::BAD_REQUEST,
                                            Error::Unauthenticated => StatusCode::UNAUTHORIZED,
                                            Error::Denied => StatusCode::FORBIDDEN,
                                            Error::Capacity => StatusCode::TOO_MANY_REQUESTS,
                                            Error::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
                                        },
                                        Vec::new(),
                                    )
                                }),
                            )
                        }
                    }),
                )
                .await;
        });
    }
}
