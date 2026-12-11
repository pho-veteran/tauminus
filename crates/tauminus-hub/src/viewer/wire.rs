// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Values exchanged over the mutually authenticated Hub connection.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub vault: String,
    pub device: String,
    pub binding: String,
    pub action: Action,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Issue {
        /// Big-endian Unix retry deadline (8 bytes), then a random nonce (16 bytes), in hex.
        request_id: String,
        viewer: String,
        instance: String,
        session: u64,
        lifetime: u32,
    },
    Redeem {
        invitation: String,
    },
    Host {
        invitation: String,
        target: Target,
    },
    Acknowledge {
        invitation: String,
        target: Target,
        lease: String,
        expires_at: i64,
    },
    Withdraw {
        invitation: String,
    },
}
impl Action {
    pub fn ticket(&self) -> Option<&str> {
        match self {
            Self::Issue { .. } => None,
            Self::Redeem { invitation }
            | Self::Host { invitation, .. }
            | Self::Acknowledge { invitation, .. }
            | Self::Withdraw { invitation } => Some(invitation),
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    pub instance: String,
    pub session: u64,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Response {
    Issued {
        invitation: String,
        expires_at: i64,
    },
    Pending,
    Bound {
        instance: String,
        session: u64,
        certificate: String,
        binding: String,
        expires_at: i64,
    },
    Acknowledged,
    Ready {
        owner: String,
        instance: String,
        session: u64,
        lease: String,
        expires_at: i64,
    },
    Withdrawn,
}
