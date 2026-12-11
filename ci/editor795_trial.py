# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Run the packaged #795 control in a disposable hosted runner, retaining misses."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
CONTROL = "3faecd30e10682621bef60cf522301068be9dbef"
def stamp():
    return datetime.now(timezone.utc).isoformat()
def write(path, obj):
    path.write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n", encoding="utf-8")
def run(args, path, env=None):
    with path.open("w", encoding="utf-8") as log:
        return subprocess.run(args, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT).returncode
def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()
def digest(file):
    with file.open("rb") as stream:
        h = hashlib.sha256()
        while chunk := stream.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()
def app_names():
    ext = ".exe" if os.name == "nt" else ""
    directory = ROOT / "target/release"
    return directory, directory / ("tauminus-desktop" + ext), directory / ("xtask" + ext)
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cohort")
    parser.add_argument("trial", type=int)
    opts = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("GITHUB_REPOSITORY","").lower() != "pho-veteran/tauminus":
        sys.exit("This sampler is for the reserved public-fork hosted job only.")
    out = ROOT / "bench-out" / f"trial-{opts.trial}"
    out.mkdir(parents=True)
    profile = Path(os.environ["RUNNER_TEMP"]) / (f"editor795-profile-{opts.trial}")
    profile.mkdir()
    env = dict(os.environ)
    for key in ("CONFIG", "CACHE", "DATA", "STATE"):
        d = profile / key.lower()
        d.mkdir()
        env["XDG_" + key + "_HOME"] = str(d)
    directory, app, helper = app_names()
    requested = "dom" if opts.cohort == "mac-dom" else "auto"
    manifest = {
        "sourceControl": CONTROL, "sourceControlTree": git("rev-parse", CONTROL + "^{tree}"),
        "measurementHead": git("rev-parse", "HEAD"), "measurementTree": git("rev-parse", "HEAD^{tree}"),
        "sourceDelta": git("diff", "--name-only", CONTROL, "HEAD").splitlines(),
        "instrumentation": {f: git("rev-parse", "HEAD:" + f) for f in ("apps/desktop/src/bench/editor.tsx", "apps/desktop/src/bench/run.ts")},
        "packageSha256": {f.name: digest(f) for f in (app, helper)},
        "rendererRequest": requested, "runner": {k: env.get(k) for k in ("RUNNER_NAME","RUNNER_OS","RUNNER_ARCH","ImageOS","ImageVersion","GITHUB_RUN_ID","GITHUB_JOB")},
        "platform": platform.platform(), "python": platform.python_version(), "cohort": opts.cohort,
        "trial": opts.trial, "startedUtc": stamp(),
    }
    write(out / "package.json", manifest)
    if sys.platform == "linux":
        env["WEBKIT_DISABLE_DMABUF_RENDERER"] = "1"
        cmd = ["xvfb-run", "-a", "-s", "-screen 0 1280x800x24", "dbus-run-session", "--", "bash", "-c",
            'xrandr --current > "$3/display-before.txt"; bash ci/bench.sh "$1" "$2" "$3"; status=$?; xrandr --current > "$3/display-after.txt"; exit "$status"',
            "_", str(app), str(directory), str(out)]
        run(["dpkg-query", "-W", "libwebkit2gtk-4.1-0", "xvfb"], out / "webview.txt")
        run(["lscpu"], out / "cpu.txt")
    elif sys.platform == "darwin":
        cmd = ["bash", "ci/bench.sh", str(app), str(directory), str(out)]
        run(["sw_vers"], out / "os.txt")
        run(["sysctl", "hw.model", "hw.memsize", "hw.logicalcpu"], out / "hardware.txt")
        appid = json.loads((ROOT / "apps/desktop/src-tauri/tauri.conf.json").read_text())["identifier"]
        # Archive only this application's prior state on the throwaway VM.
        previous = profile / "prior"
        previous.mkdir()
        for parent in ("Application Support", "Caches", "WebKit", "HTTPStorages", "Saved Application State"):
            p = Path.home() / "Library" / parent / (appid + (".savedState" if parent == "Saved Application State" else ""))
            if p.exists():
                shutil.move(str(p), str(previous / parent))
    else:
        env["WEBVIEW2_USER_DATA_FOLDER"] = str(profile / "webview2")
        env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--use-gl=angle --use-angle=warp"
        env["PYTHONUTF8"] = "1"
        cmd = ["pwsh", "-NoProfile", "-File", "ci/bench.ps1", str(app), str(directory), str(out)]
        run(["pwsh", "-NoProfile", "-Command", "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate | ConvertTo-Json"], out / "display.txt")
        (out / "browser-args.txt").write_text(env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"])
    with (out / "terminal-grader.log").open("w", encoding="utf-8") as f, (out / "host-activity.log").open("w", encoding="utf-8") as host:
        child = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=f, stderr=subprocess.STDOUT)
        while child.poll() is None:
            print(stamp(), file=host, flush=True)
            if os.name == "nt":
                listing = ["tasklist", "/FO", "CSV", "/NH"]
            else:
                listing = ["ps", "-A", "-o", "pid,pcpu,rss,time,comm"]
                print("loadavg", os.getloadavg(), file=host, flush=True)
            subprocess.run(listing, stdout=host, stderr=host)
            try:
                child.wait(10)
            except subprocess.TimeoutExpired:
                pass
    native = child.returncode
    editor = run([sys.executable, "-B", "ci/bench_editor.py", str(out)], out / "editor-grader.log", env)
    raw = run([sys.executable, "-B", "ci/editor795_receipts.py", str(out), opts.cohort], out / "receipt-grader.log", env)
    write(out / "exit-codes.json", {"native": native, "editor": editor, "raw": raw, "finishedUtc": stamp()})
    print(opts.cohort, opts.trial, "native", native, "editor", editor, "raw", raw, flush=True)
    # Preserve the receipts and run the next trial even if an official gate misses.
    for log in ("editor-grader.log", "receipt-grader.log"):
        print((out / log).read_text(encoding="utf-8", errors="replace"))
    return raw or editor or native
if __name__ == "__main__":
    sys.exit(main())
