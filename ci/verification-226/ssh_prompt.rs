// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Serve an ephemeral host key on loopback. The packaged app cancels before sign-in.

use russh::keys::{Algorithm, PrivateKey};
use russh::server;
use std::sync::Arc;
use tokio::net::TcpListener;

struct Prompt;

impl server::Handler for Prompt {
    type Error = russh::Error;
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519)?;
    let config = Arc::new(server::Config {
        keys: vec![key],
        ..Default::default()
    });
    let listener = TcpListener::bind(("127.0.0.1", 37470)).await?;
    std::fs::write(std::env::args_os().nth(1).expect("ready file"), b"ready")?;
    loop {
        let (socket, _) = listener.accept().await?;
        let config = config.clone();
        tokio::spawn(async move {
            if let Ok(session) = server::run_stream(config, socket, Prompt).await {
                let _ = session.await;
            }
        });
    }
}
