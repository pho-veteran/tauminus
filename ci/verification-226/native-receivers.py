# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Exercise the packaged desktop and read only our fixture receipt on an ephemeral runner."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import threading
import time
import urllib.request

root = Path.cwd()
dist = root / "apps/desktop/dist"
marker = "tauminus-226-" + os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"] + "-" + platform.system()

def prepare():
    page = dist / "index.html"
    html = page.read_text(encoding="utf-8")
    print("Production index SHA-256:", hashlib.sha256(page.read_bytes()).hexdigest(), flush=True)
    assert html.count("</body>") == 1
    program = Path(__file__).with_name("native-receivers.js").read_text(encoding="utf-8")
    assert program.count("__RECEIVER_ID__") == 1
    (dist / "verify-226.js").write_text(program.replace("__RECEIVER_ID__", marker), encoding="utf-8")
    page.write_text(html.replace("</body>", '<script type="module" src="./verify-226.js"></script></body>'), encoding="utf-8")

def run():
    hits = []
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
        def log_message(self, *args):
            pass
    with http.server.ThreadingHTTPServer(("127.0.0.1", 37469), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with urllib.request.urlopen("http://127.0.0.1:37469/control", timeout=4) as response:
            assert response.read() == b"ok"
        windows = platform.system() == "Windows"
        exe = root / "target/debug" / ("tauminus-desktop.exe" if windows else "tauminus-desktop")
        clipboard = (["powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", "Get-Clipboard -Raw"]
                     if windows else ["pbpaste"])
        receipt = None
        with (Path(os.environ["RUNNER_TEMP"]) / "tauminus-226-app.log").open("wb") as log:
            app = subprocess.Popen([str(exe)], stdout=log, stderr=subprocess.STDOUT, cwd=root)
            try:
                deadline = time.monotonic() + 150
                while time.monotonic() < deadline and app.poll() is None:
                    data = subprocess.run(clipboard, capture_output=True, timeout=15).stdout.strip()
                    try:
                        value = json.loads(data)
                    except (ValueError, UnicodeError):
                        value = None
                    if isinstance(value, dict) and value.get("marker") == marker:
                        receipt = value
                        break
                    time.sleep(1)
            finally:
                if app.poll() is None:
                    app.terminate()
                    try:
                        app.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        app.kill()
                        app.wait(timeout=10)
                server.shutdown()
        print("Engine:", platform.platform(), "local receiver:", hits, "native clipboard receipt:", receipt, flush=True)
        expected = {"marker":marker,"before":True,"lost":1,"rejected":True,"same":True,"csp":True}
        if receipt != expected or hits != ["/control"]:
            raise RuntimeError("Packaged receiver did not meet the expected result")

if sys.argv[1:] == ["prepare"]:
    prepare()
elif sys.argv[1:] == ["run"]:
    run()
else:
    raise SystemExit("expected prepare or run")
