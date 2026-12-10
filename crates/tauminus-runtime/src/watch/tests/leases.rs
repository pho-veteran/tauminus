// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

async fn host() -> Host {
    let sessions = Arc::new(SessionManager::new(SessionConfig::default()));
    let service = WatchHost::install(sessions, roots(), vec![cert(HOST)], key(HOST_KEY)).unwrap();
    let listener = Arc::new(TcpListener::bind(("127.0.0.1", 0)).await.unwrap());
    Host { service, listener }
}

async fn output(
    host: &Host,
    pem: &str,
    secret: &str,
    lease: WatchLease,
) -> (
    io::Result<(Vec<u8>, WatchOutput)>,
    JoinHandle<io::Result<()>>,
) {
    let (socket, worker) = host.socket().await;
    let result = WatchOutput::connect_lease(
        socket,
        ServerName::try_from("localhost").unwrap(),
        roots(),
        vec![cert(pem)],
        key(secret),
        lease,
    )
    .await;
    (result, worker)
}

async fn denied_output(host: &Host, pem: &str, secret: &str, lease: WatchLease) {
    let (result, worker) = output(host, pem, secret, lease).await;
    assert!(result.is_err());
    assert_eq!(
        worker.await.unwrap().unwrap_err().kind(),
        io::ErrorKind::PermissionDenied
    );
}

#[tokio::test]
async fn original_session_accepts_only_the_enrolled_leaf_and_its_live_lease() {
    let exercise = async {
        let host = host().await;
        let mut original = session(&host.service.sessions);
        let target = host.service.target(original.id).unwrap();
        let missing = SessionId::new(u64::MAX);
        assert!(host.service.target(missing).is_err());
        let until = SystemTime::now() + Duration::from_secs(600);
        let mut stale = target;
        stale.instance[0] ^= 1;
        let issue = |target, until| host.service.allow_until(&cert(PHONE), target, until);
        assert!(issue(stale, until).is_err());
        assert!(
            issue(
                WatchTarget {
                    session: missing,
                    ..target
                },
                until
            )
            .is_err()
        );
        assert!(issue(target, SystemTime::UNIX_EPOCH).is_err());
        assert!(
            issue(
                target,
                SystemTime::now() + MAX_WATCH_LEASE + Duration::from_secs(60)
            )
            .is_err()
        );

        original.emit(b"original prompt").await;
        let (uninvited, worker) = host.peer("localhost", PHONE, PHONE_KEY, target).await;
        assert!(uninvited.is_err());
        assert!(worker.await.unwrap().is_err());
        let lease = issue(target, until).unwrap();
        denied_output(&host, TABLET, TABLET_KEY, lease).await;
        denied_output(
            &host,
            PHONE,
            PHONE_KEY,
            WatchLease {
                target: stale,
                ..lease
            },
        )
        .await;
        let other = session(&host.service.sessions);
        denied_output(
            &host,
            PHONE,
            PHONE_KEY,
            WatchLease {
                target: WatchTarget {
                    session: other.id,
                    ..target
                },
                ..lease
            },
        )
        .await;
        let mut unknown = lease;
        unknown.id[0] ^= 1;
        denied_output(&host, PHONE, PHONE_KEY, unknown).await;
        let (legacy, worker) = host.peer("localhost", PHONE, PHONE_KEY, target).await;
        assert!(legacy.is_err());
        assert!(worker.await.unwrap().is_err());

        let (result, worker) = output(&host, PHONE, PHONE_KEY, lease).await;
        let (history, mut viewer) = result.unwrap();
        assert_eq!(history, b"original prompt");
        original.emit(b"live output").await;
        assert_eq!(viewer.next_chunk().await.unwrap(), b"live output");
        viewer.0.write_all(b"x").await.unwrap();
        viewer.0.flush().await.unwrap();
        assert_eq!(
            worker.await.unwrap().unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert!(original.input.try_recv().is_err());
        original.emit(b"owner continues").await;
    };
    timeout(Duration::from_secs(15), exercise).await.unwrap();
}

#[tokio::test]
async fn revoking_one_idle_lease_preserves_other_leases_and_the_device_grant() {
    let exercise = async {
        let host = host().await;
        let mut original = session(&host.service.sessions);
        let target = host.service.allow(&cert(PHONE), original.id).unwrap();
        let until = SystemTime::now() + Duration::from_secs(600);
        let removed = host
            .service
            .allow_until(&cert(PHONE), target, until)
            .unwrap();
        let kept = host
            .service
            .allow_until(&cert(PHONE), target, until)
            .unwrap();
        assert_ne!(removed.id, kept.id);
        let (first, first_worker) = output(&host, PHONE, PHONE_KEY, removed).await;
        let (_, mut first) = first.unwrap();
        let (copy, copy_worker) = output(&host, PHONE, PHONE_KEY, removed).await;
        let (_, mut copy) = copy.unwrap();
        let (socket, screen_worker) = host.socket().await;
        let (_, mut screen) = WatchScreen::connect_lease(
            socket,
            ServerName::try_from("localhost").unwrap(),
            roots(),
            vec![cert(PHONE)],
            key(PHONE_KEY),
            kept,
        )
        .await
        .unwrap();
        let (local, local_worker) = host.peer("localhost", PHONE, PHONE_KEY, target).await;
        let (_, mut local) = local.unwrap();
        host.service.revoke_lease(removed).await;
        assert!(first_worker.await.unwrap().is_err());
        assert!(first.next_chunk().await.is_err());
        assert!(copy_worker.await.unwrap().is_err());
        assert!(copy.next_chunk().await.is_err());
        denied_output(&host, PHONE, PHONE_KEY, removed).await;
        original.emit(b"still watching").await;
        assert!(
            matches!(screen.next_frame().await.unwrap(), WatchScreenFrame::Bytes(bytes) if bytes == b"still watching")
        );
        assert_eq!(local.next_chunk().await.unwrap(), b"still watching");
        host.service.revoke(&cert(PHONE)).await;
        assert!(screen_worker.await.unwrap().is_err());
        assert!(local_worker.await.unwrap().is_err());
        assert!(screen.next_frame().await.is_err());
        assert!(local.next_chunk().await.is_err());
        denied_output(&host, PHONE, PHONE_KEY, kept).await;
    };
    timeout(Duration::from_secs(15), exercise).await.unwrap();
}

#[tokio::test]
async fn lease_expiry_disconnects_an_idle_viewer_and_denies_reconnect() {
    let host = host().await;
    let mut original = session(&host.service.sessions);
    let target = host.service.target(original.id).unwrap();
    let lease = host
        .service
        .allow_until(
            &cert(PHONE),
            target,
            SystemTime::now() + Duration::from_secs(30),
        )
        .unwrap();
    let (result, worker) = output(&host, PHONE, PHONE_KEY, lease).await;
    let (_, mut viewer) = result.unwrap();
    let longer = host
        .service
        .allow_until(
            &cert(PHONE),
            target,
            SystemTime::now() + Duration::from_secs(600),
        )
        .unwrap();
    let (result, other_worker) = output(&host, PHONE, PHONE_KEY, longer).await;
    let (_, mut other) = result.unwrap();
    // Advance only the lease clock after the real TLS connection is attached.
    // Its ordinary socket idle deadline is still ninety seconds away.
    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(31)).await;
    tokio::time::resume();
    assert_eq!(
        timeout(Duration::from_secs(3), worker)
            .await
            .unwrap()
            .unwrap()
            .unwrap_err()
            .kind(),
        io::ErrorKind::PermissionDenied
    );
    assert!(viewer.next_chunk().await.is_err());
    denied_output(&host, PHONE, PHONE_KEY, lease).await;
    original.emit(b"owner remains attached").await;
    assert_eq!(other.next_chunk().await.unwrap(), b"owner remains attached");
    host.service.revoke_lease(longer).await;
    assert!(other_worker.await.unwrap().is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn invited_viewer_observes_the_owners_existing_local_process() {
    use tauminus_app::LocalShells;
    use tauminus_domain::{LocalShell, TerminalSize};
    use tauminus_pty::NativePtyLauncher;

    async fn owner_line(owner: &mut mpsc::UnboundedReceiver<Vec<u8>>) -> Vec<u8> {
        let mut bytes = Vec::new();
        while !bytes.ends_with(b"\n") {
            bytes.extend(owner.recv().await.unwrap());
        }
        bytes
    }

    let exercise = async {
        let host = host().await;
        let sessions = &host.service.sessions;
        let shells = LocalShells::new(Arc::new(NativePtyLauncher), Arc::clone(sessions));
        let (sink, mut desktop) = mpsc::unbounded_channel();
        let script = r#"
            stty -echo || exit 1
            printf 'ready %s\n' "$$"
            while IFS= read -r line; do
                printf '%s %s\n' "$$" "$line"
            done
        "#;
        let shell = LocalShell {
            program: Some("/bin/sh".into()),
            args: vec!["-c".into(), script.into()],
            cwd: None,
            env: Vec::new(),
        };
        let session = shells
            .open(&shell, TerminalSize::default(), Sink(sink))
            .unwrap();
        let ready = owner_line(&mut desktop).await;
        let pid: u32 = std::str::from_utf8(&ready)
            .unwrap()
            .trim_end()
            .strip_prefix("ready ")
            .unwrap()
            .parse()
            .unwrap();
        assert_ne!(pid, 0);
        let target = host.service.target(session).unwrap();
        let lease = host
            .service
            .allow_until(
                &cert(PHONE),
                target,
                SystemTime::now() + Duration::from_secs(600),
            )
            .unwrap();
        let (result, worker) = output(&host, PHONE, PHONE_KEY, lease).await;
        let (history, mut viewer) = result.unwrap();
        assert_eq!(history, ready);
        sessions.write(session, b"first\n".to_vec()).await.unwrap();
        let reply = owner_line(&mut desktop).await;
        assert_eq!(
            std::str::from_utf8(&reply).unwrap().trim_end(),
            format!("{pid} first")
        );
        let mut seen = Vec::new();
        while seen.len() < reply.len() {
            seen.extend(viewer.next_chunk().await.unwrap());
        }
        assert_eq!(seen, reply);
        host.service.revoke_lease(lease).await;
        assert!(worker.await.unwrap().is_err());
        assert!(viewer.next_chunk().await.is_err());
        sessions.write(session, b"second\n".to_vec()).await.unwrap();
        let reply = owner_line(&mut desktop).await;
        assert_eq!(
            std::str::from_utf8(&reply).unwrap().trim_end(),
            format!("{pid} second")
        );
        sessions.close_and_wait(session).await.unwrap();
    };
    timeout(Duration::from_secs(15), exercise).await.unwrap();
}

#[tokio::test(start_paused = true)]
async fn a_blocked_lease_write_rechecks_expiry_before_releasing_bytes() {
    use std::future::{Future, poll_fn};
    use std::task::Poll;

    let rights = Arc::new(Rights::default());
    let session = SessionId::new(1);
    let lease = WatchLease {
        target: WatchTarget {
            instance: [42; 16],
            session,
        },
        id: [3; 16],
    };
    rights
        .allow_until(b"peer", lease, SystemTime::now() + Duration::from_secs(10))
        .unwrap();
    let binding = rights.bind(b"peer", session, Some(lease.id)).unwrap();
    let (socket, mut receiver) = tokio::io::duplex(1);
    let mut writer = GrantedWriter {
        output: socket,
        rights: &rights,
        connection: binding.id,
        session,
    };
    writer.write_all(b"A").await.unwrap();
    {
        let mut pending = std::pin::pin!(writer.write_all(b"B"));
        poll_fn(|cx| {
            assert!(pending.as_mut().poll(cx).is_pending());
            Poll::Ready(())
        })
        .await;
        tokio::time::advance(Duration::from_secs(11)).await;
        assert_eq!(receiver.read_u8().await.unwrap(), b'A');
        assert_eq!(
            pending.await.unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
    }
    drop(writer);
    assert!(receiver.read_u8().await.is_err());
    assert!(rights.bind(b"peer", session, Some(lease.id)).is_err());
}
