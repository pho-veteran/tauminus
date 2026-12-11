// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Exercise the published HTTP service with disposable mTLS identities and an OAuth authority.

use std::{
    io::{BufRead, BufReader, Write as _},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tauminus_team::{DeviceId, DeviceKeys, Entry, Invite, Keyring, Log, Role, VaultId};

use super::{blocked_receiver, database_config, device, hex, invoke, membership, ok, submit};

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

fn start_service(
    dir: &Path,
    mode: &str,
    roles: &Value,
) -> (Child, ChildStdin, BufReader<ChildStdout>) {
    let mut run = fixture(dir, mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = run.stdin.take().unwrap();
    let events = BufReader::new(run.stdout.take().unwrap());
    writeln!(input, "{roles}").unwrap();
    (run, input, events)
}

fn https_identity(dir: &Path, vault: VaultId, device: &DeviceKeys, name: &str) -> Value {
    let der = std::fs::read(dir.join(format!("{name}.der"))).unwrap();
    let hash = ring::digest::digest(&ring::digest::SHA256, &der);
    let hash = hash.as_ref().try_into().unwrap();
    let binding = device.bind_viewer_certificate("tauminus-test", vault, hash);
    json!({
        "vault": hex(&vault.0),
        "device": hex(&device.id().0),
        "binding": hex(&binding),
    })
}

fn log_identity(dir: &Path, vault: VaultId, device: &DeviceKeys, name: &str) -> Value {
    let bytes = std::fs::read(dir.join(format!("{name}.der"))).unwrap();
    let hash = ring::digest::digest(&ring::digest::SHA256, &bytes);
    let binding =
        device.bind_log_certificate("tauminus-test", vault, hash.as_ref().try_into().unwrap());
    json!({"vault": hex(&vault.0), "device": hex(&device.id().0), "binding": hex(&binding)})
}

fn signed_log_fixture(log: &Log, owner: &DeviceKeys, viewer: &DeviceKeys) -> (String, String) {
    use tauminus_hub::team_logs::{Grant, Member, set_access};

    let ring = Keyring::open(log, owner).unwrap();
    let sealed =
        tauminus_team::seal_team_log(log, &ring, owner, [7; 16], 1, b"signed-in log read").unwrap();
    ok(&invoke(&["put-team-log"], &sealed.to_bytes()));
    let admin = Member {
        vault: log.vault(),
        device: owner.id(),
        subject: &owner.card().user,
    };
    set_access(&admin, viewer.id(), Grant::View).unwrap();
    set_access(&admin, owner.id(), Grant::ViewAndExport).unwrap();
    (hex(&sealed.digest()), STANDARD.encode(sealed.to_bytes()))
}

fn framed<'a>(entries: impl IntoIterator<Item = &'a Entry>) -> Vec<u8> {
    let mut history = Vec::new();
    for entry in entries {
        let bytes = entry.to_bytes();
        history.extend(u32::try_from(bytes.len()).unwrap().to_be_bytes());
        history.extend(bytes);
    }
    history
}

fn prepare_legacy_vault_and_stale_invitations(
    db: &mut postgres::Client,
    vault: VaultId,
    owner: DeviceId,
    viewer: DeviceId,
) {
    // Exercise an existing installation as well as a new signed membership.
    let mut legacy = db.transaction().unwrap();
    legacy
        .execute(
            "DELETE FROM tauminus_hub.viewer_members WHERE vault=$1",
            &[&&vault.0[..]],
        )
        .unwrap();
    legacy
        .execute(
            "UPDATE tauminus_hub.vaults SET viewer_membership_head=NULL WHERE id=$1",
            &[&&vault.0[..]],
        )
        .unwrap();
    legacy.commit().unwrap();
    ok(&invoke(&["init-db"], &[]));
    let indexed: Vec<String> = db
        .query(
            "SELECT subject FROM tauminus_hub.viewer_members WHERE vault=$1 ORDER BY subject",
            &[&&vault.0[..]],
        )
        .unwrap()
        .into_iter()
        .map(|row| row.get(0))
        .collect();
    assert_eq!(indexed, ["owner", "viewer"]);
    // All 128 connections have already lost viewer liveness. A fresh
    // invitation must succeed even when their original links expire later.
    db.execute(
        "INSERT INTO tauminus_hub.viewer_invitations
         (id,vault,owner_device,owner_cert,viewer_device,instance,session_id,expires_at,viewer_seen_until,issued_sequence)
         SELECT decode(md5(i::text) || md5(i::text),'hex'), $1, $2, decode(repeat('00',32),'hex'),
         $3, decode(repeat('00',16),'hex'), decode(repeat('00',8),'hex'),
         floor(extract(epoch FROM clock_timestamp()))::bigint + 3600, 0, 0
         FROM generate_series(1,128) AS n(i)",
        &[&&vault.0[..],&&owner.0[..],&&viewer.0[..]],
    ).unwrap();
}

fn poll_behind_signed_addition(
    db: &mut postgres::Client,
    vault: VaultId,
    pin: Invite,
    addition: &Entry,
    fixture_input: &mut ChildStdin,
) {
    let mut gate = database_config().connect(postgres::NoTls).unwrap();
    let gate_pid = gate
        .query_one("SELECT pg_backend_pid()", &[])
        .unwrap()
        .get(0);
    let mut held = gate.transaction().unwrap();
    held.query_one(
        "SELECT id FROM tauminus_hub.vaults WHERE id=$1 FOR UPDATE",
        &[&&vault.0[..]],
    )
    .unwrap();
    let writer = membership(pin, std::slice::from_ref(addition));
    let writer_pid = blocked_receiver(db, gate_pid);
    writeln!(fixture_input, "poll").unwrap();
    blocked_receiver(db, writer_pid);
    held.commit().unwrap();
    ok(&writer.wait_with_output().unwrap());
}

fn fill_unredeemed_quota(db: &mut postgres::Client, vault: VaultId, recipient: DeviceId) {
    // Two HTTPS invitations already exist. Leave the 128th slot for the
    // next HTTPS request so the fixture checks both sides of the limit.
    let copies = db
        .execute(
            "INSERT INTO tauminus_hub.viewer_invitations
             (id,vault,owner_device,owner_cert,viewer_device,instance,session_id,expires_at,issued_sequence)
             SELECT sha256(p.id || int4send(n)), p.vault,p.owner_device,p.owner_cert,
                    p.viewer_device,p.instance,p.session_id,p.expires_at,p.issued_sequence
             FROM tauminus_hub.viewer_invitations p CROSS JOIN generate_series(1,125) AS copies(n)
             WHERE p.vault=$1 AND p.viewer_device=$2 AND p.viewer_cert IS NULL",
            &[&&vault.0[..], &&recipient.0[..]],
        )
        .unwrap();
    assert_eq!(copies, 125);
}

fn admit_two_waiting_issuers(vault: VaultId, input: &mut ChildStdin) {
    use std::time::{Duration, Instant};

    let mut gate = database_config().connect(postgres::NoTls).unwrap();
    let mut inspect = database_config().connect(postgres::NoTls).unwrap();
    let mut lock = gate.transaction().unwrap();
    lock.query_one(
        "SELECT id FROM tauminus_hub.vaults WHERE id=$1 FOR UPDATE",
        &[&&vault.0[..]],
    )
    .unwrap();
    writeln!(input, "fill quota").unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let waiting: i64 = inspect.query_one(
            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
             AND application_name='tauminus-hub' AND wait_event_type='Lock'
             AND query LIKE 'SELECT first_hash, sequence, head_hash, viewer_membership_head%FOR UPDATE'",
            &[],
        ).unwrap().get(0);
        if waiting >= 2 {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "both invitation requests must be waiting for the same vault"
        );
        inspect.query_one("SELECT pg_sleep(0.01)", &[]).unwrap();
    }
    lock.commit().unwrap();
}

fn expect_stage(events: &mut impl BufRead, stage: &str) {
    let mut line = String::new();
    events.read_line(&mut line).unwrap();
    assert_eq!(line.trim_end(), stage);
}

fn check_lost_issuance_and_receipt_quota(
    db: &mut postgres::Client,
    vault: VaultId,
    input: &mut ChildStdin,
    events: &mut impl BufRead,
) {
    expect_stage(events, "lost issuance response");
    let committed = db
        .query_one(
            "SELECT i.id,i.expires_at FROM tauminus_hub.viewer_invitations i
         JOIN tauminus_hub.viewer_issue_receipts r ON r.invitation=i.id WHERE i.vault=$1",
            &[&&vault.0[..]],
        )
        .unwrap();
    let response = json!({
        "state": "issued",
        "invitation": hex(committed.get(0)),
        "expires_at": committed.get::<_, i64>(1),
    });
    writeln!(input, "{response}").unwrap();
    expect_stage(events, "fill receipt quota");
    let inserted = db.execute(
        "INSERT INTO tauminus_hub.viewer_issue_receipts (request_hash,vault,lifetime,retry_until)
         SELECT sha256($1::bytea || int4send(n)),$1,90,floor(extract(epoch FROM clock_timestamp()))::bigint+180
         FROM generate_series(1,255) AS copies(n)",
        &[&&vault.0[..]],
    ).unwrap();
    assert_eq!(inserted, 255);
    writeln!(input, "fill receipt quota").unwrap();
    expect_stage(events, "expire receipts");
    let expired = db.execute(
        "UPDATE tauminus_hub.viewer_issue_receipts SET retry_until=0 WHERE vault=$1 AND invitation IS NULL",
        &[&&vault.0[..]],
    ).unwrap();
    assert_eq!(expired, 255);
    writeln!(input, "expire receipts").unwrap();
}

fn exercise_service(
    dir: &Path,
    roles: &Value,
    db: &mut postgres::Client,
    teammate: DeviceId,
    (before_join, join): (Invite, &Entry),
    (before_leave, leave): (Invite, Entry),
) {
    let vault = join.vault;
    let (mut run, mut input, mut events) = start_service(dir, "exercise", roles);
    check_lost_issuance_and_receipt_quota(db, vault, &mut input, &mut events);
    expect_stage(&mut events, "poll");
    poll_behind_signed_addition(db, vault, before_join, join, &mut input);
    expect_stage(&mut events, "fill quota");
    fill_unredeemed_quota(db, vault, teammate);
    admit_two_waiting_issuers(vault, &mut input);
    expect_stage(&mut events, "remove teammate");
    ok(&submit(before_leave, &[leave]));
    let remaining: i64 = db
        .query_one(
            "SELECT count(*) FROM tauminus_hub.viewer_invitations WHERE vault=$1 AND viewer_device=$2",
            &[&&vault.0[..], &&teammate.0[..]],
        )
        .unwrap()
        .get(0);
    assert_eq!(remaining, 0);
    writeln!(input, "remove teammate").unwrap();
    drop(input);
    std::io::copy(&mut events, &mut std::io::stdout()).unwrap();
    assert!(run.wait().unwrap().success());
}

fn commit_without_viewer_projection(
    db: &mut postgres::Client,
    before: Invite,
    log: &Log,
    changes: &[Entry],
) {
    // The previous writer stores the complete signed suffix and advances the
    // vault head in one transaction. It predates the viewer projection.
    let vault = log.vault();
    let after = log.invite();
    let mut tx = db.transaction().unwrap();
    tx.execute(
        "INSERT INTO tauminus_hub.membership_batches (vault,first_sequence,history)
         VALUES ($1,$2,$3)",
        &[
            &&vault.0[..],
            &i64::try_from(changes[0].seq).unwrap(),
            &framed(changes),
        ],
    )
    .unwrap();
    let advanced = tx
        .execute(
            "UPDATE tauminus_hub.vaults SET sequence=$2,head_hash=$3
             WHERE id=$1 AND head_hash=$4 AND viewer_membership_head=$4",
            &[
                &&vault.0[..],
                &i64::try_from(after.seq).unwrap(),
                &&after.head[..],
                &&before.head[..],
            ],
        )
        .unwrap();
    assert_eq!(advanced, 1);
    tx.commit().unwrap();
}

fn exercise_host_restoration(
    dir: &Path,
    db: &mut postgres::Client,
    owner: &DeviceKeys,
    viewer: &DeviceKeys,
    other_vault: VaultId,
) {
    let vault = VaultId::random().unwrap();
    let second_admin = device("membership-admin");
    let (mut log, first) = Log::create(vault, owner).unwrap();
    let pin = log.invite();
    let ring = Keyring::open(&log, owner).unwrap();
    let admin = log
        .add_member(owner, &ring, second_admin.card(), Role::Admin, true)
        .unwrap();
    log.extend([&admin]).unwrap();
    let member = log
        .add_member(owner, &ring, viewer.card(), Role::View, false)
        .unwrap();
    log.extend([&member]).unwrap();
    ok(&submit(pin, &[first, admin, member]));
    let accounts = json!({
        "owner": https_identity(dir, vault, owner, "owner"),
        "viewer": https_identity(dir, vault, viewer, "viewer"),
        "membership-admin": https_identity(dir, vault, &second_admin, "membership-admin"),
        "other-vault": https_identity(dir, other_vault, owner, "owner"),
    });
    let (mut run, mut input, mut events) = start_service(dir, "host-restoration", &accounts);
    for (stage, roles) in [
        ("demote host", &[Role::View][..]),
        ("restore host", &[Role::Use][..]),
        ("batch host roles", &[Role::View, Role::Admin][..]),
        ("repair host roles", &[Role::View, Role::Use][..]),
    ] {
        expect_stage(&mut events, stage);
        let before = log.invite();
        let issued = db
            .query_one(
                "SELECT count(*),count(lease_id) FROM tauminus_hub.viewer_invitations
                 WHERE vault=$1 AND issued_sequence=$2",
                &[&&vault.0[..], &i64::try_from(before.seq).unwrap()],
            )
            .unwrap();
        let expected = if stage == "restore host" {
            (0, 0)
        } else {
            (2, 1)
        };
        assert_eq!((issued.get::<_, i64>(0), issued.get::<_, i64>(1)), expected);
        let mut changes = Vec::new();
        for &role in roles {
            let ring = Keyring::open(&log, &second_admin).unwrap();
            let entry = log
                .set_access(
                    &second_admin,
                    &ring,
                    &owner.card().user,
                    (role, role == Role::Admin),
                    &[],
                )
                .unwrap();
            log.extend([&entry]).unwrap();
            changes.push(entry);
        }
        if stage == "repair host roles" {
            commit_without_viewer_projection(db, before, &log, &changes);
        }
        ok(&submit(before, &changes));
        let retained: bool = db
            .query_one(
                "SELECT EXISTS(SELECT 1 FROM tauminus_hub.viewer_invitations WHERE vault=$1)",
                &[&&vault.0[..]],
            )
            .unwrap()
            .get(0);
        assert!(!retained, "obsolete invitations survived {stage}");
        writeln!(input, "{stage}").unwrap();
    }
    drop(input);
    assert!(run.wait().unwrap().success());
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
    let enrolled = log.invite();
    let entries = [first, add];
    ok(&submit(pin, &entries));
    let (log_version, log_envelope) = signed_log_fixture(&log, &owner, &viewer);
    let mut db = database_config().connect(postgres::NoTls).unwrap();
    prepare_legacy_vault_and_stale_invitations(&mut db, vault, owner.id(), viewer.id());
    // A previous-version writer already committed the signed addition. Retry
    // that same suffix on the new binary, without another schema upgrade.
    db.execute(
        "UPDATE tauminus_hub.vaults SET viewer_membership_head=$2 WHERE id=$1",
        &[&&vault.0[..], &&pin.head[..]],
    )
    .unwrap();
    db.execute(
        "DELETE FROM tauminus_hub.viewer_members WHERE vault=$1 AND device=$2",
        &[&&vault.0[..], &&viewer.id().0[..]],
    )
    .unwrap();
    ok(&submit(pin, &entries[1..]));
    exercise_host_restoration(dir.path(), &mut db, &owner, &viewer, vault);
    let teammate = device("teammate");
    let join = log
        .add_member(&owner, &ring, teammate.card(), Role::View, false)
        .unwrap();
    log.extend([&join]).unwrap();
    let joined = log.invite();
    let leave = log
        .remove_member(&owner, &ring, &teammate.card().user, &[])
        .unwrap();
    log.extend([&leave]).unwrap();
    let desktop = log.invite();
    std::fs::write(
        dir.path().join("membership.bin"),
        framed(entries.iter().chain([&join, &leave])),
    )
    .unwrap();
    let ring = Keyring::open(&log, &owner).unwrap();
    let removal = log
        .remove_member(&owner, &ring, &viewer.card().user, &[])
        .unwrap();
    let roles = json!({
        "owner": https_identity(dir.path(), vault, &owner, "owner"),
        "viewer": https_identity(dir.path(), vault, &viewer, "viewer"),
        "owner-alt": https_identity(dir.path(), vault, &owner, "owner-alt"),
        "teammate": hex(&teammate.id().0),
        "log_viewer": log_identity(dir.path(), vault, &viewer, "viewer"),
        "log_owner": log_identity(dir.path(), vault, &owner, "owner"), "log_version": log_version, "log_envelope": log_envelope,
        "checkpoint": {"first": hex(&desktop.first), "seq": desktop.seq, "head": hex(&desktop.head)},
        "membership_args": ["accept-membership",hex(&pin.first),pin.seq.to_string(),hex(&pin.head)],
        "membership_input": STANDARD.encode(framed([&removal])),
    });
    exercise_service(
        dir.path(),
        &roles,
        &mut db,
        teammate.id(),
        (enrolled, &join),
        (joined, leave),
    );
    let retained: Vec<String> = db
        .query(
            "SELECT subject FROM tauminus_hub.viewer_members WHERE vault=$1",
            &[&&vault.0[..]],
        )
        .unwrap()
        .into_iter()
        .map(|row| row.get(0))
        .collect();
    assert_eq!(retained, ["owner"]);
    let stale: i64 = db.query_one(
        "SELECT count(*) FROM tauminus_hub.viewer_invitations WHERE vault=$1 AND viewer_seen_until=0",
        &[&&vault.0[..]],
    ).unwrap().get(0);
    assert_eq!(stale, 0);
}
