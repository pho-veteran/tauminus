# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Observe a real owner and viewer using two separate installed WebKit profiles."""

import contextlib
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

ELEMENT = "element-6066-11e4-a52e-4f735466cecf"
APP = "io.github.kkloudtarus.tauminus"


def wait_for(test, seconds=30):
    limit = time.monotonic() + seconds
    while time.monotonic() < limit:
        value = test()
        if value:
            return value
        time.sleep(0.15)
    raise AssertionError("Timed out waiting for " + (test.__doc__ or test.__qualname__))


def stays_true(test, seconds):
    end = time.monotonic() + seconds
    while True:
        assert test(), test.__doc__ or test.__qualname__
        remaining = end - time.monotonic()
        if remaining <= 0:
            return
        time.sleep(min(0.15, remaining))


class DeviceFlow:
    """Disposable OAuth authority. The two users enter distinct credentials on its web page."""

    def __init__(self):
        self.passwords = {name: secrets.token_urlsafe(18) for name in ("owner", "viewer")}
        self.flows = {}
        self.tokens = {}

    @staticmethod
    def reply(request, status, data, content_type="application/json"):
        body = json.dumps(data).encode() if content_type == "application/json" else data.encode()
        request.send_response(status)
        request.send_header("Content-Type", content_type)
        request.send_header("Cache-Control", "no-store")
        request.send_header("Content-Length", str(len(body)))
        request.end_headers()
        request.wfile.write(body)

    def handle(self, request):
        if request.path == "/activate" and request.command == "GET":
            self.reply(request, 200,
                       '<form method="post" action="/activate">'
                       '<label>Account<input name="account" required></label>'
                       '<label>Password<input name="password" type="password" required></label>'
                       '<label>User code<input name="user_code" required></label>'
                       '<button type="submit">Approve device</button></form>', "text/html")
            return True
        if request.command != "POST" or request.path not in ("/activate", "/device", "/token"):
            return False
        n = int(request.headers.get("Content-Length", "0"))
        assert 0 <= n <= 16384
        form = urllib.parse.parse_qs(request.rfile.read(n).decode())
        def first(name):
            return form.get(name, [""])[0]
        now = int(time.time())
        if request.path == "/device" and first("client_id") == "fixture-desktop":
            user_code = secrets.token_hex(3).upper()
            code = secrets.token_urlsafe(32)
            self.flows[code] = dict(user_code=user_code, expires_at=now+300, account=None)
            self.reply(request, 200, dict(user_code=user_code, device_code=code, expires_in=300,
                       interval=1, verification_uri=f"https://localhost:{request.server.server_port}/activate"))
        elif request.path == "/activate":
            account = first("account")
            flow = next((f for f in self.flows.values() if f["user_code"] == first("user_code")), None)
            if (flow is None or flow["expires_at"] <= now or flow["account"] is not None
                    or account not in self.passwords
                    or not secrets.compare_digest(first("password"), self.passwords[account])):
                self.reply(request, 403, {"error": "access_denied"})
            else:
                flow["account"] = account
                self.reply(request, 200, "Device approved.", "text/html")
        elif (request.path == "/token" and first("client_id") == "fixture-desktop" and
              first("grant_type") == "urn:ietf:params:oauth:grant-type:device_code"):
            code = first("device_code")
            flow = self.flows.get(code)
            if not flow or flow["expires_at"] <= now:
                self.reply(request, 400, {"error": "expired_token"})
            elif flow["account"] is None:
                self.reply(request, 400, {"error": "authorization_pending"})
            else:
                token = secrets.token_urlsafe(32)
                self.tokens[token] = (flow["account"], now+900)
                del self.flows[code]
                self.reply(request, 200, dict(access_token=token, token_type="Bearer", expires_in=900))
        else:
            self.reply(request, 400, {"error": "invalid_request"})
        return True


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Browser:
    def __init__(self, endpoint):
        self.endpoint = endpoint
        self.session = ""

    def http(self, verb, path, payload=None):
        body = None if payload is None else json.dumps(payload).encode()
        req = urllib.request.Request(self.endpoint + path, method=verb, data=body,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=75) as result:
                return json.load(result)["value"]
        except urllib.error.HTTPError as exc:
            error = json.loads(exc.read())["value"]
            raise RuntimeError(f"WebDriver {verb} {path}: {error['error']}") from exc

    def command(self, method, path, data=None):
        return self.http(method, "/session/" + self.session + path, data)

    def js(self, code, *args):
        return self.command("POST", "/execute/sync", {"script": code, "args": args})

    def elements(self, selector):
        return self.command("POST", "/elements", {"using": "css selector", "value": selector})

    def select(self, selector):
        return wait_for(lambda: next(iter(self.elements(selector)), None))

    def button(self, label):
        def find():
            return self.js("""
                return [...document.querySelectorAll('button,[role="menuitem"]')].find(el =>
                  el.getBoundingClientRect().width > 0 && el.getAttribute('aria-disabled') !== 'true' &&
                  (el.textContent.trim() === arguments[0] || el.getAttribute('aria-label') === arguments[0])) || null;
            """, label)
        self.click(wait_for(find))

    def click(self, element):
        self.command("POST", "/element/" + element[ELEMENT] + "/click", {})

    def type(self, element, text):
        self.command("POST", "/element/" + element[ELEMENT] + "/value", {"text": text, "value": list(text)})

    def keys(self, text):
        actions = [{"type": action, "value": key} for key in text for action in ("keyDown", "keyUp")]
        self.command("POST", "/actions", {"actions": [{"type": "key", "id": "keyboard", "actions": actions}]})

    def menu(self, text):
        tab = self.select('[role="tab"][aria-selected="true"]')
        self.command("POST", "/actions", {"actions":[{"type":"pointer", "id":"mouse",
            "parameters":{"pointerType":"mouse"},"actions":[
            {"type":"pointerMove","x":0,"y":0,"origin":tab},
            {"type":"pointerDown","button":2},{"type":"pointerUp","button":2}]}]})
        self.button(text)

    def close(self):
        self.click(self.select('[role="dialog"] button.tm-dialog-close'))

    def text(self):
        return self.js("return document.body.innerText")

    def watch_text(self):
        return self.js("""return document.querySelector('[aria-label="Read-only shared terminal"] .xterm-accessibility-tree')?.textContent || ''""")

    def owner_command(self, text):
        self.type(self.select(".xterm-helper-textarea"), text + "\ue007")


@contextlib.contextmanager
def browser(directory, binary=None, issuer=False):
    directory.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "HOME":str(directory/"home"), "XDG_CONFIG_HOME":str(directory/"config"),
           "XDG_DATA_HOME": str(directory/"data"), "XDG_CACHE_HOME":str(directory/"cache"),
           "XDG_STATE_HOME":str(directory/"state"), "XDG_RUNTIME_DIR":str(directory/"runtime"),
           "TAURI_WEBVIEW_AUTOMATION":"true", "WEBKIT_DISABLE_DMABUF_RENDERER":"1", "SHELL":"/bin/bash"}
    for key in ("HOME","XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_CACHE_HOME","XDG_STATE_HOME","XDG_RUNTIME_DIR"):
        Path(env[key]).mkdir(mode=0o700, parents=True, exist_ok=True)
    listen = port()
    with open(directory/"webdriver.log", "wb") as log:
        process = subprocess.Popen([os.environ.get("TAUMINUS_WEBKIT_DRIVER","WebKitWebDriver"), "--port="+str(listen)],
                                   env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        driver = Browser("http://127.0.0.1:"+str(listen))
        try:
            def started():
                assert process.poll() is None, "WebKitWebDriver failed to start"
                try:
                    return driver.http("GET", "/status")["ready"]
                except (OSError, http.client.HTTPException):
                    return False
            wait_for(started)
            options = {"acceptInsecureCerts":True} if issuer else {}
            if binary:
                options["webkitgtk:browserOptions"] = {"binary":str(binary)}
            session = driver.http("POST","/session",{"capabilities":{"alwaysMatch":options}})
            driver.session = session["sessionId"]
            yield driver
        finally:
            try:
                if driver.session:
                    driver.command("DELETE","")
            finally:
                process.terminate()
                process.wait(timeout=15)


def exercise(roles, certificate_dir, hub_port, issuer_port, flow, remove_member):
    binary = Path(os.environ["TAUMINUS_VIEWER_TEST_DESKTOP"]).resolve(strict=True)
    root = certificate_dir/"two-profiles"
    host_port = port()
    issuer = f"https://localhost:{issuer_port}"
    for name in ("owner", "viewer"):
        dest = root/name/"config"/APP/"team-viewer"
        dest.mkdir(mode=0o700, parents=True)
        data = {**roles[name], "hub":f"https://localhost:{hub_port}/v1/viewer-invitations",
                "deviceAuthorizationEndpoint":issuer+"/device", "tokenEndpoint":issuer+"/token",
                "clientId":"fixture-desktop", "audience":"tauminus-test", "checkpoint":roles["checkpoint"], "peers":{roles["owner"]["device"]:f"https://localhost:{host_port}"}}
        (dest/"profile.json").write_text(json.dumps(data))
        (dest/"watch.json").write_text(json.dumps({"listen":f"127.0.0.1:{host_port}" if name=="owner" else None}))
        files = {"membership.bin":"membership.bin", "device-cert.pem":name+".pem", "device-key.pem":name+".key", "hub-ca.pem":"ca.pem",
                 "issuer-ca.pem":"ca.pem","watch-host-ca.pem":"ca.pem"}
        if name == "owner":
            files.update({"watch-device-ca.pem":"ca.pem","watch-host-cert.pem":"server.pem","watch-host-key.pem":"server.key"})
        for destname, original in files.items():
            shutil.copyfile(certificate_dir/original, dest/destname)
            (dest/destname).chmod(0o600)

    with contextlib.ExitStack() as opened:
        owner = opened.enter_context(browser(root/"owner", binary))
        viewer = opened.enter_context(browser(root/"viewer", binary))
        approval = opened.enter_context(browser(root/"sign-in", issuer=True))
        with binary.open("rb") as stream:
            digest = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        receipt = {"source":os.environ.get("GITHUB_SHA", os.environ.get("TAUMINUS_TEST_COMMIT")),
                   "binary_sha256":digest.hexdigest(),
                   "accounts":[], "scenarios":{}}
        for client in (owner,viewer):
            wait_for(lambda: client.elements('[role="tab"][aria-selected="true"]'))
        def login(client, account):
            client.button("Sign in to your team")
            code = wait_for(lambda: client.js("return document.querySelector('[role=dialog] strong')?.textContent || null"))
            url = client.js("return [...document.querySelectorAll('[role=dialog] button')].map(b=>b.textContent.trim()).find(s=>s.startsWith('https://'))")
            assert url == issuer+"/activate"
            approval.command("POST","/url",{"url":url})
            for name,value in (("account",account),("password",flow.passwords[account]),("user_code",code)):
                approval.type(approval.select("[name="+name+"]"),value)
            approval.button("Approve device")
            wait_for(lambda: "Device approved." in approval.text())
            wait_for(lambda: client.elements('[role="dialog"] input.tm-input'))
            receipt["accounts"].append(account)

        pidfile = root/"owner"/"original.pid"
        owner.owner_command(f"""printf '%s\\n' "$$" > '{pidfile}'""")
        host_pid = int(wait_for(lambda: pidfile.read_text().strip() if pidfile.exists() else ""))
        assert Path(f"/proc/{host_pid}/exe").resolve().name in ("bash","sh","dash")
        receipt["original_shell_pid"] = host_pid

        viewer.menu("Join shared session…")
        login(viewer, "viewer")
        viewer_id = viewer.js("return document.querySelector('[role=dialog] input[readonly]').value")
        assert viewer_id == roles["viewer"]["device"]
        viewer.close()

        def invite(first=False, short=False):
            owner.menu("Share session…")
            if first:
                login(owner,"owner")
            owner.type(owner.select('[role="dialog"] input.tm-input'), viewer_id)
            if short:
                owner.click(owner.select('[role="dialog"] select option[value="60"]'))
            started = time.time()
            owner.button("Create viewer invitation")
            ticket = wait_for(lambda: owner.js("return document.querySelector('[role=dialog] input[readonly]')?.value || null"))
            assert len(ticket)==64
            expires_at = owner.js("return Date.parse(document.querySelector('[role=dialog] time').dateTime) / 1000")
            if short:
                assert int(started) + 60 <= expires_at <= int(time.time()) + 60
            owner.close()
            return ticket, expires_at

        def join(ticket):
            viewer.menu("Join shared session…")
            viewer.type(viewer.select('[role="dialog"] input.tm-input:not([readonly])'),ticket)
            viewer.button("Watch session")

        def fresh(marker):
            fragment = secrets.token_hex(6)
            observed = f"{marker}-{fragment}-{host_pid}"
            dest = root/"owner"/f"proof-{fragment}.txt"
            owner.owner_command(f"""printf '%s-%s-%s\\n' '{marker}' '{fragment}' "$$" | tee '{dest}'""")
            wait_for(lambda: dest.read_text().strip()==observed if dest.exists() else False)
            return observed

        def check_read_only():
            # Both devices type into the same read. Only the owner's line may complete it.
            nonce = secrets.token_hex(6)
            answer = root/"owner"/f"read-{nonce}.txt"
            owner.owner_command(f"""printf 'READ-%s\\n' '{nonce}'; IFS= read -r reply; printf '%s\\n' "$reply" > '{answer}'""")
            wait_for(lambda: f"READ-{nonce}" in viewer.watch_text())
            terminal = '[aria-label="Read-only shared terminal"]'
            viewer.click(viewer.select(terminal + " .xterm-screen"))
            wait_for(lambda: viewer.js("return document.activeElement?.matches(arguments[0])", terminal + " textarea"))
            viewer.keys(f"viewer-{nonce}\ue007")
            stays_true(lambda: not answer.exists(), 1.5)
            owner.owner_command("owner-" + nonce)
            wait_for(lambda: answer.exists() and answer.stat().st_size)
            assert answer.read_text().strip() == "owner-" + nonce

        def check_cutoff(kind, first=False, saved_expired=None):
            private_line = fresh("OWNER-ONLY")
            ticket, expires_at = invite(first=first, short=kind=="expiry")
            join(ticket)
            wait_for(lambda: "Watching · read only" in viewer.text())
            line = fresh("WATCH")
            wait_for(lambda: line in viewer.watch_text())
            assert private_line not in viewer.watch_text()
            check_read_only()
            if kind=="expiry":
                # Require fresh original-shell output near the advertised deadline.
                stays_true(lambda: "Watching · read only" in viewer.text(), max(0, expires_at - time.time() - 10))
                before_expiry = fresh("BEFORE-EXPIRY")
                wait_for(lambda: before_expiry in viewer.watch_text(), expires_at - time.time())
            if kind=="withdrawal":
                owner.menu("Share session…")
                owner.button("Stop sharing")
                wait_for(lambda: not owner.elements('[role="dialog"]'))
            elif kind=="token_revocation":
                flow.tokens = {token:claims for token,claims in flow.tokens.items() if claims[0] != "viewer"}
            elif kind=="membership_removal":
                remove_member()
            def ended():
                if "The shared session ended." not in viewer.text():
                    return False
                if kind=="expiry":
                    assert time.time() >= expires_at, "viewer ended before the advertised expiry"
                return True
            wait_for(ended, 25)
            after = []
            def remains_cut_off():
                screen = viewer.watch_text()
                return ended() and all(marker not in screen for marker in after)
            for marker in ("SURVIVES", "STILL-LIVE"):
                after.append(fresh(marker))
                stays_true(remains_cut_off, 2.5)
            if kind != "withdrawal":
                owner.menu("Share session…")
                wait_for(lambda: "Create viewer invitation" in owner.text())
                owner.close()
            viewer.close()
            join(ticket)
            if kind=="token_revocation":
                wait_for(lambda: "Your team sign-in expired" in viewer.text())
                viewer.button("Sign in again")
                login(viewer, "viewer")
                viewer.close()
                join(ticket)
            wait_for(lambda: "no longer have access" in viewer.text())
            viewer.close()
            if saved_expired is not None:
                join(saved_expired)
                wait_for(lambda: "no longer have access" in viewer.text())
                viewer.close()
            receipt["scenarios"][kind] = dict(fresh_output=line, owner_after=after[-1], owner_after_samples=after,
                active_view_ended=True, reconnect_denied=True, viewer_stdin_disabled=True)
            if kind=="expiry":
                receipt["scenarios"][kind].update(expires_at=expires_at, near_expiry_output=before_expiry)
            if saved_expired is not None:
                receipt["scenarios"][kind]["expired_ticket_denied_after_sign_in"] = True
            print("viewer UI:",kind,"fresh output from shell",host_pid,"then cutoff and denied reconnect",flush=True)
            return ticket

        expired = check_cutoff("expiry",first=True)
        check_cutoff("withdrawal")
        check_cutoff("token_revocation", saved_expired=expired)
        check_cutoff("membership_removal")
        out = os.environ.get("TAUMINUS_VIEWER_TEST_RECEIPT")
        if out:
            Path(out).write_text(json.dumps(receipt,indent=2)+"\n")
