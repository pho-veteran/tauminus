# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Run the real Hub TLS listener against a disposable token introspection service."""

import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import http.server
import json
import os
import queue
from pathlib import Path
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse

mode, profile, hub_binary = sys.argv[1:]
profile = Path(profile)


def openssl(*arguments):
    subprocess.run(["openssl", *arguments], cwd=profile, check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=15)


def prepare():
    openssl("req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
            "-subj", "/CN=disposable Tauminus test CA", "-keyout", "ca.key", "-out", "ca.pem",
            "-addext", "basicConstraints=critical,CA:TRUE")
    for name in ("server", "owner", "viewer", "owner-alt", "membership-admin"):
        openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=" + name,
                "-keyout", name + ".key", "-out", name + ".csr")
        usage = "serverAuth" if name == "server" else "clientAuth"
        (profile / "extension.cnf").write_text(
            "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
            "extendedKeyUsage=" + usage + "\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n")
        openssl("x509", "-req", "-days", "1", "-in", name + ".csr", "-CA", "ca.pem",
                "-CAkey", "ca.key", "-CAcreateserial", "-out", name + ".pem",
                "-extfile", "extension.cnf")
        openssl("x509", "-in", name + ".pem", "-outform", "DER", "-out", name + ".der")


class Authority(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if not self.server.device_flow or not self.server.device_flow.handle(self):
            self.send_error(404)

    def do_POST(self):
        if self.server.device_flow and self.server.device_flow.handle(self):
            return
        expected = b"fixture-client:fixture-introspection-secret"
        proof = "Basic " + base64.b64encode(expected).decode()
        if self.path != "/introspect" or self.headers.get("Authorization") != proof:
            self.send_error(403)
            return
        fields = urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        token = fields.get("token", [""])[0]
        claims = {"active": False}
        if self.server.operator_checks and token in ("owner-token", "viewer-token", "membership-admin-token"):
            claims = dict(active=True, iss="https://fixture-issuer.invalid", aud="tauminus-test",
                          sub=token.removesuffix("-token"), scope="tauminus.viewer", token_type="Bearer",
                          exp=int(time.time()) + 120)
        if self.server.operator_checks and token in ("viewer-log-token", "owner-log-token"):
            claims = dict(active=True, iss="https://fixture-issuer.invalid", aud="tauminus-test",
                          sub=token.split("-")[0], scope="tauminus.logs.view tauminus.logs.export",
                          token_type="Bearer", exp=int(time.time()) + 120)
        if self.server.operator_checks and token in ("viewer-bound-log", "viewer-other-cert", "viewer-unknown-cnf"):
            name = "owner" if token == "viewer-other-cert" else "viewer"
            thumbprint = base64.urlsafe_b64encode(hashlib.sha256((profile / (name + ".der")).read_bytes()).digest())
            confirmation = {"x5t#S256": thumbprint.rstrip(b"=").decode()}
            if token == "viewer-unknown-cnf":
                confirmation = {"unsupported": "fixture"}
            claims = dict(active=True, iss="https://fixture-issuer.invalid", aud="tauminus-test",
                          sub="viewer", scope="tauminus.logs.view", token_type="Bearer",
                          exp=int(time.time()) + 120, cnf=confirmation)
        if self.server.operator_checks and token == "owner-view-only":
            claims = dict(active=True, iss="https://fixture-issuer.invalid", aud="tauminus-test",
                          sub="owner", scope="tauminus.logs.view", token_type="Bearer",
                          exp=int(time.time()) + 120)
        if self.server.device_flow and token in self.server.device_flow.tokens:
            account, expiry = self.server.device_flow.tokens[token]
            claims = dict(active=expiry > time.time(), iss="https://fixture-issuer.invalid",
                          aud="tauminus-test", sub=account, scope="tauminus.viewer",
                          token_type="Bearer", exp=expiry)
        data = json.dumps(claims).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def exercise_host_restoration(call, synchronize, issue, target):
    def live_invitations():
        pending_request, active_request = issue(), issue()
        pending = call("owner", pending_request)
        active = call("owner", active_request)
        assert active["invitation"] != pending["invitation"]
        assert active["state"] == pending["state"] == "issued"
        ticket = active["invitation"]
        redeem = dict(kind="redeem", invitation=ticket)
        assert call("viewer", redeem) == {"state": "pending"}
        grant = call("owner", dict(kind="host", invitation=ticket, target=target))
        assert grant["state"] == "bound"
        lease = os.urandom(16).hex()
        assert call("owner", dict(kind="acknowledge", invitation=ticket, target=target,
                                  lease=lease, expires_at=grant["expires_at"])) == {"state": "acknowledged"}
        ready = call("viewer", redeem)
        assert ready["state"] == "ready" and ready["lease"] == lease
        deadline = min(pending["expires_at"], ready["expires_at"])
        return ((pending_request, pending["invitation"]), (active_request, ticket)), deadline

    def check_revoked(previous):
        tickets, until = previous
        for request, ticket in tickets:
            call("owner", request, 403)
            call("owner", dict(kind="host", invitation=ticket, target=target), 403)
            call("viewer", dict(kind="redeem", invitation=ticket), 403)
        assert time.time() < until, "the original invitations expired before checking revocation"

    original = live_invitations()
    issued, _ = original
    pending_request, _ = issued[0]
    admin_ticket = call("membership-admin", issue())["invitation"]
    assert call("membership-admin", dict(kind="withdraw", invitation=admin_ticket)) == {"state": "withdrawn"}
    call("membership-admin", pending_request, 403)
    call("other-vault", pending_request, 403, token="owner-token", cert="owner")
    synchronize("demote host")
    check_revoked(original)
    call("owner", issue(), 403)
    synchronize("restore host")
    check_revoked(original)
    for stage in ("batch host roles", "repair host roles"):
        original = live_invitations()
        synchronize(stage)
        check_revoked(original)
    live_invitations()


def request_id(deadline):
    return (deadline.to_bytes(8, "big", signed=True) + os.urandom(16)).hex()


def exercise_issue_recovery(call, synchronize, issue):
    request = issue()
    call("owner", request, discard=True)
    print("lost issuance response", flush=True)
    committed = json.loads(input())
    # A later database second would reveal a retry that silently extended the original grant.
    next_second = committed["expires_at"] - request["lifetime"] + 1
    time.sleep(max(0, next_second - time.time()) + 0.05)
    assert call("owner", request) == committed
    for changed in (dict(instance="ab" * 16), dict(session=8), dict(lifetime=30)):
        call("owner", {**request, **changed}, 403)
    call("owner-alt", request, 403, token="owner-token")
    synchronize("fill receipt quota")
    assert call("owner", request) == committed
    call("owner", issue(), 429)
    synchronize("expire receipts")
    simultaneous = issue()
    with ThreadPoolExecutor(max_workers=2) as workers:
        first, second = workers.map(lambda _: call("owner", simultaneous), range(2))
    assert first == second and first["invitation"] != committed["invitation"]
    assert call("owner", dict(kind="withdraw", invitation=first["invitation"])) == {"state": "withdrawn"}
    call("owner", simultaneous, 403)
    alternate = call("owner-alt", issue(), token="owner-token")["invitation"]
    assert call("owner-alt", dict(kind="withdraw", invitation=alternate), token="owner-token") == {"state": "withdrawn"}
    return request, committed


def exercise_request_cutoff(call, issue, target):
    cutoff = int(time.time()) + 10
    request = issue(request_id=request_id(cutoff))
    original = call("owner", request)
    time.sleep(max(0, cutoff - time.time()) + 0.05)
    # A new issue collects the expired receipt while the original grant is still live.
    fresh = call("owner", issue())
    call("owner", request, 400)
    call("owner", issue(request_id=request_id(int(time.time()) + 600)), 400)
    assert call("owner", dict(kind="host", invitation=original["invitation"], target=target)) == {"state": "pending"}
    for value in (original, fresh):
        assert call("owner", dict(kind="withdraw", invitation=value["invitation"])) == {"state": "withdrawn"}


def exercise():
    roles = json.loads(input())

    def synchronize(stage):
        print(stage, flush=True)
        assert input() == stage

    authority = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Authority)
    authority.device_flow = None
    authority.operator_checks = True
    if mode == "exercise" and os.environ.get("TAUMINUS_VIEWER_TEST_DESKTOP"):
        import viewer_ui
        authority.device_flow = viewer_ui.DeviceFlow()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(profile / "server.pem", profile / "server.key")
    authority.socket = tls.wrap_socket(authority.socket, server_side=True)
    thread = threading.Thread(target=authority.serve_forever, daemon=True)
    thread.start()
    settings = dict(DEVICE_CA=profile / "ca.pem", SERVER_CERT=profile / "server.pem",
                    SERVER_KEY=profile / "server.key", ISSUER_CA=profile / "ca.pem",
                    INTROSPECTION_URL="https://localhost:%d/introspect" % authority.server_port,
                    ISSUER="https://fixture-issuer.invalid", AUDIENCE="tauminus-test",
                    CLIENT_ID="fixture-client", CLIENT_SECRET="fixture-introspection-secret")
    env = {**os.environ, **{"TAUMINUS_VIEWER_" + k: str(v) for k, v in settings.items()}}
    process = subprocess.Popen([hub_binary, "serve-viewers", "127.0.0.1:0"], env=env,
                               stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, text=True)
    try:
        readiness = queue.Queue()
        threading.Thread(target=lambda: readiness.put(process.stdout.readline()), daemon=True).start()
        address = readiness.get(timeout=15).strip()
        assert address.startswith("127.0.0.1:"), "Hub failed to start"
        port = int(address.rsplit(":", 1)[1])

        def call(who, action, status=200, token=None, cert=None, discard=False,
                 path="/v1/viewer-invitations", body=None):
            identity = cert or who
            ctx = ssl.create_default_context(cafile=str(profile / "ca.pem"))
            ctx.load_cert_chain(profile / (identity + ".pem"), profile / (identity + ".key"))
            ctx.minimum_version = ssl.TLSVersion.TLSv1_3
            connection = http.client.HTTPSConnection("localhost", port, context=ctx, timeout=10)
            try:
                request = json.dumps(body if body is not None else {**roles[who], "action": action}).encode()
                connection.request("POST", path, request,
                                   {"Authorization": "Bearer " + (token or who + "-token"),
                                    "Content-Type": "application/json"})
                reply = connection.getresponse()
                expected = status if isinstance(status, tuple) else (status,)
                assert reply.status in expected, (who, action["kind"], reply.status, expected)
                assert reply.getheader("cache-control") == "no-store"
                if reply.status == 503:
                    assert reply.getheader("Retry-After") == "1"
                if discard:
                    assert reply.status == 200
                    return None
                data = reply.read()
                if reply.status != 200:
                    assert not data
                    return None
                if path.startswith("/v1/team-logs/"):
                    assert reply.getheader("content-type") == "application/octet-stream"
                    return data
                return json.loads(data)
            finally:
                connection.close()

        target = dict(instance="0123456789abcdef" * 2, session=7)

        def issue(**changes):
            return {**target, "kind": "issue", "viewer": roles["viewer"]["device"], "lifetime": 90,
                    "request_id": request_id(int(time.time()) + 120), **changes}

        if mode == "host-restoration":
            exercise_host_restoration(call, synchronize, issue, target)
            return
        def team_log(operation, expected=200, who="viewer", **changes):
            body = {**roles["log_" + who], "version": roles["log_version"]}
            return call(who, {"kind": operation}, expected,
                        token=changes.pop("token", who + "-log-token"),
                        path="/v1/team-logs/" + operation,
                        body={**body, **changes.pop("body", {})}, **changes)

        assert team_log("view") == base64.b64decode(roles["log_envelope"])
        team_log("export", 403)
        assert team_log("export", who="owner") == base64.b64decode(roles["log_envelope"])
        team_log("export", 401, who="owner", token="owner-view-only")
        assert team_log("view", token="viewer-bound-log") == base64.b64decode(roles["log_envelope"])
        team_log("view", 401, token="viewer-other-cert")
        team_log("view", 401, token="viewer-unknown-cnf")
        team_log("view", 401, token="viewer-token")
        team_log("view", 403, token="owner-log-token")
        team_log("view", 403, cert="owner")
        team_log("view", 403, body={"binding": roles["viewer"]["binding"]})
        team_log("view", 403, body={"vault": "ff" * 16})
        call("owner", issue(), 401, token="inactive")
        call("owner", issue(), 403, token="viewer-token")
        call("owner", issue(), 403, cert="viewer")
        original_request, issued = exercise_issue_recovery(call, synchronize, issue)
        ticket = issued["invitation"]
        assert issued["state"] == "issued"
        redeem = dict(kind="redeem", invitation=ticket)
        poll = dict(kind="host", invitation=ticket, target=target)
        assert call("owner", poll) == {"state": "pending"}
        assert call("viewer", redeem) == {"state": "pending"}
        call("viewer", redeem, 403, cert="owner")
        call("owner", {**poll, "target": {**target, "session": 8}}, 403)
        call("owner", {**poll, "target": {**target, "instance": "ff" * 16}}, 403)
        grant = call("owner", poll)
        assert grant["state"] == "bound" and grant["session"] == target["session"]
        assert grant["instance"] == target["instance"]
        assert grant["binding"] == roles["viewer"]["binding"]
        actual_leaf = base64.b64decode(grant["certificate"], validate=True)
        assert hashlib.sha256(actual_leaf).digest() == hashlib.sha256((profile / "viewer.der").read_bytes()).digest()

        handles = ["41" * 16, "42" * 16]
        ack = dict(kind="acknowledge", invitation=ticket, target=target, expires_at=grant["expires_at"])
        def acknowledge(candidate):
            return call("owner", {**ack, "lease": candidate}, (200, 403))
        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(acknowledge, handles))
        assert outcomes.count({"state": "acknowledged"}) == 1 and outcomes.count(None) == 1
        handle = handles[outcomes.index({"state": "acknowledged"})]
        assert call("owner", {**ack, "lease": handle}) == {"state": "acknowledged"}
        ready = {**target, "state": "ready", "owner": roles["owner"]["device"], "lease": handle,
                 "expires_at": grant["expires_at"]}
        assert call("viewer", redeem) == ready
        call("owner", {**ack, "lease": handles[outcomes.index(None)]}, 403)
        synchronize("poll")
        call("owner", poll, 503)
        authority.operator_checks = False
        call("owner", poll, 401)
        authority.operator_checks = True
        assert call("owner", poll) == grant
        assert call("viewer", redeem) == ready
        assert call("owner", dict(kind="withdraw", invitation=ticket)) == {"state": "withdrawn"}
        call("owner", poll, 403)
        call("viewer", redeem, 403)
        call("owner", original_request, 403)
        withdrawn = call("owner", issue())["invitation"]
        withdraw = dict(kind="withdraw", invitation=withdrawn)
        call("viewer", withdraw, 403)
        call("owner", withdraw, discard=True)
        assert call("owner", withdraw) == {"state": "withdrawn"}
        call("viewer", dict(kind="redeem", invitation=withdrawn), 403)
        expiring_request = issue(lifetime=1)
        expiring = call("owner", expiring_request)
        time.sleep(max(0, expiring["expires_at"] - time.time()) + 0.05)
        call("viewer", dict(kind="redeem", invitation=expiring["invitation"]), 403)
        call("owner", expiring_request, 403)
        exercise_request_cutoff(call, issue, target)
        retained_request = issue()
        retained = call("owner", retained_request)["invitation"]
        call("owner", {**retained_request, "viewer": roles["teammate"]}, 403)
        invite_teammate = issue(viewer=roles["teammate"])
        assert call("owner", invite_teammate)["state"] == "issued"
        synchronize("fill quota")
        competing = [issue(viewer=roles["teammate"]) for _ in range(2)]
        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(lambda r: call("owner", r, (200, 429)), competing))
        assert sum(outcome is not None for outcome in outcomes) == 1, "two issuers claimed the last slot"
        last_request, last = next((r, o) for r, o in zip(competing, outcomes) if o is not None)
        assert last["state"] == "issued" and call("owner", last_request) == last
        call("owner", issue(), 429)
        synchronize("remove teammate")
        call("owner", last_request, 403)
        restored_request = issue()
        restored = call("owner", restored_request)
        assert restored["state"] == "issued"
        assert call("viewer", dict(kind="redeem", invitation=retained)) == {"state": "pending"}
        redeem = dict(kind="redeem", invitation=restored["invitation"])
        poll = dict(kind="host", invitation=restored["invitation"], target=target)
        assert call("owner", poll) == {"state": "pending"}
        assert call("viewer", redeem) == {"state": "pending"}
        renewed_grant = call("owner", poll)
        renewed_lease = "43" * 16
        assert call("owner", {**ack, "invitation": restored["invitation"], "lease": renewed_lease,
                              "expires_at": renewed_grant["expires_at"]}) == {"state": "acknowledged"}
        assert call("viewer", redeem) == {**ready, "lease": renewed_lease, "expires_at": renewed_grant["expires_at"]}
        def remove_member():
            subprocess.run([hub_binary, *roles["membership_args"]], check=True, timeout=15,
                           input=base64.b64decode(roles["membership_input"]), stdout=subprocess.PIPE)
        if authority.device_flow:
            authority.operator_checks = False
            viewer_ui.exercise(roles, profile, port, authority.server_port, authority.device_flow, remove_member)
            authority.operator_checks = True
        else:
            remove_member()
        assert call("owner", dict(kind="withdraw", invitation=restored["invitation"])) == {"state": "withdrawn"}
        team_log("view", 403)
        team_log("export", 403)
        call("viewer", redeem, 403)
        call("owner", poll, 403)
        call("owner", restored_request, 403)
    finally:
        process.terminate()
        process.wait(timeout=10)
        authority.shutdown()
        authority.server_close()
        thread.join(timeout=5)


if mode == "prepare":
    prepare()
elif mode in ("exercise", "host-restoration"):
    exercise()
else:
    raise ValueError("unexpected fixture mode")
