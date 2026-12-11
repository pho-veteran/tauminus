// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{DeviceKeys, UserId, VaultId};

#[test]
fn a_viewer_certificate_binding_is_specific_to_the_device_vault_and_hub() {
    let device = DeviceKeys::generate(UserId::new("enrolled-viewer").unwrap()).unwrap();
    let other = DeviceKeys::generate(UserId::new("another-viewer").unwrap()).unwrap();
    let vault = VaultId::random().unwrap();
    let leaf = [9; 32];
    let signed = device.bind_viewer_certificate("https://team.example/hub", vault, &leaf);
    let card = device.card();
    let log_proof = device.bind_log_certificate("https://team.example/hub", vault, &leaf);
    assert!(
        card.verify_log_certificate("https://team.example/hub", vault, &leaf, &log_proof)
            .is_ok()
    );
    assert!(
        card.verify_log_certificate("https://team.example/hub", vault, &leaf, &signed)
            .is_err()
    );
    assert!(
        card.verify_viewer_certificate("https://team.example/hub", vault, &leaf, &log_proof)
            .is_err()
    );
    assert!(
        card.verify_viewer_certificate("https://team.example/hub", vault, &leaf, &signed)
            .is_ok()
    );
    assert!(
        card.verify_viewer_certificate("https://another.example/hub", vault, &leaf, &signed)
            .is_err()
    );
    assert!(
        card.verify_viewer_certificate(
            "https://team.example/hub",
            VaultId::random().unwrap(),
            &leaf,
            &signed
        )
        .is_err()
    );
    assert!(
        card.verify_viewer_certificate("https://team.example/hub", vault, &[8; 32], &signed)
            .is_err()
    );
    assert!(
        other
            .card()
            .verify_viewer_certificate("https://team.example/hub", vault, &leaf, &signed)
            .is_err()
    );
}
