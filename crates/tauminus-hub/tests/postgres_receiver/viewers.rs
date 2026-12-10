// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Exercise the published HTTP service with disposable mTLS identities and an OAuth authority.

use std::io::Write as _;
use std::{
    path::Path,
    process::{Command, Stdio},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::json;
use tauminus_team::{Keyring, Log, Role, VaultId};

use super::{database_config, device, hex, invoke, ok, submit};

fn fixture(dir: &Path, mode: &str) -> Command {
    let mut program = Command::new(if cfg!(windows) { "python" } else { "python3" });
    program
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/viewer_service.py"
        ))
        .arg(mode)
        .arg(dir)
        .arg(env!("CARGO_BIN_EXE_tauminus-hub"));
    program
}

#[test]
#[ignore = "requires isolated PostgreSQL, Python 3 and OpenSSL (ci/hub-postgres.sh)"]
fn signed_in_devices_issue_redeem_and_withdraw_live_viewer_invitations() {
    database_config();
    ok(&invoke(&["init-db"], &[]));
    let dir = tempfile::tempdir().unwrap();
    assert!(fixture(dir.path(), "prepare").status().unwrap().success());
    let vault = VaultId::random().unwrap();
    let owner = device("owner");
    let viewer = device("viewer");
    let (mut log, first) = Log::create(vault, &owner).unwrap();
    let ring = Keyring::open(&log, &owner).unwrap();
    let pin = log.invite();
    let add = log
        .add_member(&owner, &ring, viewer.card(), Role::View, false)
        .unwrap();
    log.extend([&add]).unwrap();
    ok(&submit(pin, &[first, add]));
    let removal = log
        .remove_member(&owner, &ring, &viewer.card().user, &[])
        .unwrap();
    let signed = removal.to_bytes();
    let mut framed = u32::try_from(signed.len()).unwrap().to_be_bytes().to_vec();
    framed.extend(signed);
    let auth = |name: &str, device: &tauminus_team::DeviceKeys| {
        let der = std::fs::read(dir.path().join(format!("{name}.der"))).unwrap();
        let hash = ring::digest::digest(&ring::digest::SHA256, &der);
        json!({
            "vault": hex(&vault.0),
            "device": hex(&device.id().0),
            "binding": hex(&device.bind_viewer_certificate("tauminus-test",vault,hash.as_ref().try_into().unwrap())),
        })
    };
    let bytes = serde_json::to_vec(&json!({
        "owner": auth("owner",&owner), "viewer": auth("viewer",&viewer),
        "membership_args": ["accept-membership",hex(&pin.first),pin.seq.to_string(),hex(&pin.head)],
        "membership_input": STANDARD.encode(&framed),
    }))
    .unwrap();
    let mut run = fixture(dir.path(), "exercise")
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    run.stdin.take().unwrap().write_all(&bytes).unwrap();
    assert!(run.wait().unwrap().success());
}
