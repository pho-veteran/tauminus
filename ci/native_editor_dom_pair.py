# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Compare both DOM selector builds in the native benchmark on one arm64 Mac."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from bench_editor import measure

ORDER = ("1-control", "2-candidate", "3-candidate", "4-control")
BASE = "f81d508f0b2202bf187f924fa0776e917021c414"
BUNDLE_ID = "io.github.kkloudtarus.tauminus"

def save(file, value):
    file.write_text(json.dumps(value, indent=2) + "\n", encoding="utf8")

def output(*args):
    return subprocess.check_output(args, text=True).strip()

def archive_profile(destination):
    library = (Path.home() / "Library").resolve(strict=True)
    profiles = [("Application Support", BUNDLE_ID), ("Caches", BUNDLE_ID),
                ("WebKit", BUNDLE_ID), ("HTTPStorages", BUNDLE_ID),
                ("HTTPStorages", BUNDLE_ID + ".binarycookies"),
                ("Preferences", BUNDLE_ID + ".plist"),
                ("Saved Application State", BUNDLE_ID + ".savedState")]
    destination.mkdir(parents=True)
    for parent, name in profiles:
        source = library / parent / name
        if source.exists():
            if source.is_symlink() or source.resolve() != source or not source.is_relative_to(library):
                raise ValueError(f"Unexpected app profile path: {source}")
            shutil.move(source, destination / (parent + "-" + name))

def check(report, trial, digest, native_exit, editor_exit):
    editor, flood = report["editor"], report["editorFlood"]
    if editor.get("errors") or editor["keys"]["n"] != 100:
        raise ValueError(f"{trial}: missing editor inputs or workload")
    if type(flood["parsedBytes"]) is not int or flood["parsedBytes"] < 100 * 1024**2:
        raise ValueError(f"{trial}: incomplete parsed PTY flood")
    if flood["renderer"] != "dom" or editor["cat"]["source"] != "xterm" or editor["typing"]["source"] != "xterm":
        raise ValueError(f"{trial}: wrong terminal renderer or timing source")
    quiet = (report["grid"]["cols"], report["grid"]["rows"])
    neighbour = (flood["cols"], flood["rows"])
    if any(type(v) is not int or v <= 0 for v in quiet + neighbour):
        raise ValueError(f"{trial}: missing grid")
    rows = measure(report)
    if any(r[1] is None for r in rows):
        raise ValueError(f"{trial}: missing native measurement")
    failed = [r[0] for r in rows if not r[-1]]
    if bool(editor_exit) != bool(failed):
        raise ValueError(f"{trial}: unexpected editor gate exit")
    return {"trial":trial, "binarySha256":digest, "quietGrid":quiet, "floodGrid":neighbour,
            "renderer":flood["renderer"], "parsedBytes":flood["parsedBytes"], "inputs":editor["keys"]["n"],
            "openMs":editor["openMs"], "keyP95Ms":editor["keys"]["p95"], "unifiedMs":editor["unifiedMs"],
            "splitMs":editor["splitMs"], "typingFps":rows[4][1], "typingDropPercent":rows[5][1],
            "floodFps":rows[6][1], "floodDropPercent":rows[7][1], "floodDurationMs":editor["cat"]["durationMs"],
            "floodFrames":editor["cat"]["frames"], "emptyRefreshSlots":editor["cat"]["emptyRefreshSlots"],
            "nativeExit":native_exit, "editorExit":editor_exit, "failedEditorRows":failed}

def pair(rows):
    if [r["trial"] for r in rows] != list(ORDER):
        raise ValueError("Four trials in both orders are required")
    hashes = [r["binarySha256"] for r in rows]
    if hashes[0] != hashes[3] or hashes[1] != hashes[2] or hashes[0] == hashes[1]:
        raise ValueError("Expected one matching binary per variant")
    if any((r["floodGrid"], r["quietGrid"]) != (rows[0]["floodGrid"], rows[0]["quietGrid"]) for r in rows):
        raise ValueError("Grid changed between trials; the renderer comparison is invalid")
    keys = ("keyP95Ms", "floodFps", "floodDropPercent", "floodDurationMs", "typingFps", "typingDropPercent")
    return [{"candidate":rows[b]["trial"], "control":rows[a]["trial"],
             **{k:round(rows[b][k]-rows[a][k],4) for k in keys}} for a,b in [(0,1),(3,2)]]

def run():
    if (os.getenv("GITHUB_ACTIONS"), os.getenv("RUNNER_OS"), platform.machine()) != ("true","macOS","arm64"):
        raise ValueError("This comparison uses a disposable macOS arm64 GitHub runner")
    if output("git","rev-parse","HEAD^") != BASE or os.getenv("VITE_TAUMINUS_RENDERER") != "dom":
        raise ValueError("Unexpected comparison base or renderer")
    out = Path("bench-out")
    out.mkdir(exist_ok=True)
    meta = {"head":output("git","rev-parse","HEAD"), "parent":BASE, "renderer":"dom",
            "runnerName":os.getenv("RUNNER_NAME"), "runnerOS":platform.platform(),
            "image":os.getenv("ImageOS"), "imageVersion":os.getenv("ImageVersion")}
    save(out/"revision-and-runner.json", meta)
    profiles = Path(os.environ["RUNNER_TEMP"]) / "native-224-dom-profiles"
    app = Path("target/release/tauminus-desktop")
    archive_profile(profiles/"initial")
    rows, errors = [], []
    for trial in ORDER:
        kind = trial.split("-")[1]
        directory = out/trial
        directory.mkdir()
        # Launch each signed arm64 executable through the same path with a fresh inode.
        staged = app.with_name("tauminus-dom-comparison-next")
        shutil.copy2(Path("trial-binaries")/kind, staged)
        staged.replace(app)
        digest = hashlib.sha256(app.read_bytes()).hexdigest()
        (directory/"binary.sha256").write_text(digest+"\n", encoding="ascii")
        native = subprocess.run(["bash","ci/bench.sh",str(app),"target/release",str(directory)]).returncode
        gate = subprocess.run([sys.executable,"-B","ci/bench_editor.py",str(directory)]).returncode
        save(directory/"status.json", {"native":native,"editor":gate})
        try:
            row = check(json.loads((directory/"report.json").read_text()),trial,digest,native,gate)
            rows.append(row)
            save(directory/"parsed-trial.json", row)
        except (OSError,ValueError,TypeError,KeyError) as exc:
            errors.append(f"{trial}: {exc}")
        archive_profile(profiles/trial)
    deltas = []
    try:
        deltas = pair(rows)
    except ValueError as exc:
        errors.append(str(exc))
    evidence = {**meta, "trials":rows, "candidateMinusControl":deltas, "errors":errors}
    save(out/"comparison.json", evidence)
    print(json.dumps(evidence,indent=2),flush=True)
    return int(bool(errors) or any(r["editorExit"] or r["nativeExit"] for r in rows))

def self_test():
    from copy import deepcopy
    win={"source":"xterm","durationMs":1000,"frames":59,"droppedShare":0,"emptyRefreshSlots":1}
    ed={"errors":[],"keys":{"n":100,"p95":18},"openMs":180,"unifiedMs":150,"splitMs":170,"typing":win,"cat":win}
    base={"editor":ed,"grid":{"cols":31,"rows":13},
          "editorFlood":{"renderer":"dom","cols":31,"rows":13,"parsedBytes":104857725}}
    samples=[check(base,n,n.split("-")[1],0,1) for n in ORDER]
    assert len(pair(samples))==2 and all(r["floodFps"]==0 for r in pair(samples))
    for field,value in [("renderer","webgl"),("parsedBytes",104857599),("cols",0)]:
        broken=deepcopy(base)
        broken["editorFlood"][field]=value
        try: check(broken,ORDER[0],"control",0,1)
        except ValueError: pass
        else: raise AssertionError(field)
    for field,value in [("binarySha256","other"),("floodGrid",(35,13)),("quietGrid",(35,13))]:
        broken=deepcopy(samples)
        broken[2][field]=value
        try: pair(broken)
        except ValueError: pass
        else: raise AssertionError(field)
    print("Seven checks cover complete samples, renderer, parsed bytes, both grids and binary pairing.")

if __name__=="__main__":
    if sys.argv[1:]==["run"]: sys.exit(run())
    if sys.argv[1:]==["self-test"]: self_test()
    else: raise SystemExit("Expected run or self-test")
