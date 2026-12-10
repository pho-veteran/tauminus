# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Run the real Hub TLS listener against a disposable token introspection service."""

import base64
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
    for name in ("server", "owner", "viewer"):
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
        if token in ("owner-token", "viewer-token"):
            claims = dict(active=True, iss="https://fixture-issuer.invalid", aud="tauminus-test",
                          sub=token.removesuffix("-token"), scope="tauminus.viewer", token_type="Bearer",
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


def exercise():
    roles = json.load(sys.stdin)
    authority = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Authority)
    authority.device_flow = None
    if os.environ.get("TAUMINUS_VIEWER_TEST_DESKTOP"):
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

        def call(who, action, status=200, token=None, cert=None):
            identity = cert or who
            ctx = ssl.create_default_context(cafile=str(profile / "ca.pem"))
            ctx.load_cert_chain(profile / (identity + ".pem"), profile / (identity + ".key"))
            ctx.minimum_version = ssl.TLSVersion.TLSv1_3
            connection = http.client.HTTPSConnection("localhost", port, context=ctx, timeout=10)
            try:
                request = json.dumps({**roles[who], "action": action}).encode()
                connection.request("POST", "/v1/viewer-invitations", request,
                                   {"Authorization": "Bearer " + (token or who + "-token"),
                                    "Content-Type": "application/json"})
                reply = connection.getresponse()
                data = reply.read()
                assert reply.status == status, (who, action["kind"], reply.status, status)
                assert reply.getheader("cache-control") == "no-store"
                if status != 200:
                    assert not data
                    return None
                return json.loads(data)
            finally:
                connection.close()

        target = dict(instance="0123456789abcdef" * 2, session=7)
        issue = dict(kind="issue", viewer=roles["viewer"]["device"], lifetime=90, **target)
        call("owner", issue, 401, token="inactive")
        call("owner", issue, 403, token="viewer-token")
        call("owner", issue, 403, cert="viewer")
        issued = call("owner", issue)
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
        actual_leaf = base64.b64decode(grant["certificate"], validate=True)
        assert hashlib.sha256(actual_leaf).digest() == hashlib.sha256((profile / "viewer.der").read_bytes()).digest()

        handle = "41" * 16
        ack = dict(kind="acknowledge", invitation=ticket, target=target, lease=handle,
                   expires_at=grant["expires_at"])
        assert call("owner", ack) == {"state": "acknowledged"}
        assert call("owner", ack) == {"state": "acknowledged"}
        assert call("viewer", redeem) == {**target, "state": "ready", "owner": roles["owner"]["device"], "lease": handle,
                                           "expires_at": grant["expires_at"]}
        call("owner", {**ack, "lease": "42" * 16}, 403)
        withdrawn = call("owner", issue)["invitation"]
        assert call("owner", dict(kind="withdraw", invitation=withdrawn)) == {"state": "withdrawn"}
        call("viewer", dict(kind="redeem", invitation=withdrawn), 403)
        expiring = call("owner", {**issue, "lifetime": 1})
        time.sleep(max(0, expiring["expires_at"] - time.time()) + 0.05)
        call("viewer", dict(kind="redeem", invitation=expiring["invitation"]), 403)
        def remove_member():
            subprocess.run([hub_binary, *roles["membership_args"]], check=True, timeout=15,
                           input=base64.b64decode(roles["membership_input"]), stdout=subprocess.PIPE)
        if authority.device_flow:
            viewer_ui.exercise(roles, profile, port, authority.server_port, authority.device_flow, remove_member)
        else:
            remove_member()
        call("viewer", redeem, 403)
        call("owner", poll, 403)
    finally:
        process.terminate()
        process.wait(timeout=10)
        authority.shutdown()
        authority.server_close()
        thread.join(timeout=5)


if mode == "prepare":
    prepare()
elif mode == "exercise":
    exercise()
else:
    raise ValueError("unexpected fixture mode")
