#!/usr/bin/env python3
"""Regrade a mirrored DOM/WebGL baseline with the merge's original grader."""
import contextlib
import csv
import hashlib
import importlib.util
import io
import json
import math
import re
import shutil
import sys
import tempfile
from pathlib import Path

def require(condition, message):
    if not condition:
        raise ValueError(message)

def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def stock_grader(path, expected):
    data = path.read_bytes()
    oid = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
    require(oid == expected, "Original grader blob mismatch")
    spec = importlib.util.spec_from_file_location("merged_bench_summary", path)
    grader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(grader)
    return grader

def launch(folder, renderer, grader):
    report = load(folder / "report.json")
    summary = load(folder / "summary.json")
    code = int((folder / "terminal.exit").read_text())
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp)
        for name in ("report.json", "samples.csv", "launched_ms"):
            shutil.copyfile(folder / name, dest / name)
        with contextlib.redirect_stdout(io.StringIO()):
            replay = grader.main(dest, system="Darwin", require_animated_spinner=True)
        require(replay == code and load(dest / "summary.json") == summary, "Stock regrade mismatch")
    require(report["renderersAtStart"] == report["renderersAtEnd"] == [renderer] * 4, "Renderer changed or fell back")
    require(report["spinnerMode"] == "animated" and report["reducedMotionRequested"] is True, "Motion settings differ")
    display = (folder / "display-power.txt").read_text()
    mode = re.search(r"CoreGraphics mode: (\d+) x (\d+), reported refresh: ([\d.]+) Hz", display)
    cadence = re.search(r"Native display-link cadence: ([\d.]+) Hz \((\d+) intervals in ([\d.]+) s\)", display)
    arch = display.splitlines()[0]
    require(arch in ("arm64", "x86_64") and mode and cadence, "Missing native Mac display evidence")
    hz, intervals, seconds = float(cadence[1]), int(cadence[2]), float(cadence[3])
    require(59.5 <= hz <= 60.5 and intervals >= 90 and seconds > 0 and abs(intervals / seconds - hz) < 0.1, "Native cadence outside 60 Hz")
    reported = float(mode[3])
    require(reported == 0 or 59.5 <= reported <= 60.5, "CoreGraphics mode conflicts with measured cadence")
    grid = report["grid"]
    require(all(isinstance(grid[k], int) and grid[k] > 0 for k in ("cols", "rows")), "Invalid pane grid")
    notes = (folder / "report.json.log").read_text().splitlines()
    require(any(f'four panes, {grid["cols"]} x {grid["rows"]}; focus true, visible' in line for line in notes), "Four visible, focused benchmark panes were not confirmed at startup")
    logged = [json.loads(line.split(" done: ", 1)[1]) for line in notes if re.search(r"yes round [123] done: ", line)]
    with (folder / "samples.csv").open(newline="") as file:
        records = [(int(t), int(w)) for t, _, w in csv.reader(file) if t.isdigit()]
    cases = report["scenarios"]
    require([s["name"] for s in cases] == grader.SCENARIOS and all(s["completed"] for s in cases), "Incomplete original fixture")
    require(len(logged) == 3, "Expected one byte record per mixed round")
    phases = [json.loads(line.split(" timing: ", 1)[1]) for line in notes if " timing: " in line]
    require(len(phases) == 5 and all(math.isclose(p["p99Probe"]["latencyMs"], s["latencyMs"]["p99"], abs_tol=1e-6) for p, s in zip(phases, cases[2:])), "Missing or mismatched raw input p99 trace")
    rows = []
    previous = None
    for index, case in enumerate(cases):
        duration = (case["endedAt"] - case["startedAt"]) / 1000
        require(duration > 0, "Empty sample duration")
        row = {"name":case["name"], "frames":case["frames"], "fps":case["frames"]/duration,
               "dropPercent":100 * case["droppedShare"], "inputCount":case["latencyMs"]["n"],
               "inputP99Ms":case["latencyMs"]["p99"]}
        if index >= 4:
            record = logged[index - 4]
            require(all(record[k] == v for k, v in case.items()), "Round note mismatches raw scenario")
            parsed = record["parsedBytes"]
            require(len(parsed) == 3 and all(type(b) is int and b > 0 for b in parsed), "Missing parsed bytes for a flood pane")
            settle = [w for t, w in records if case["endedAt"] + 5000 <= t <= case["endedAt"] + 25000]
            require(settle and settle[-1] > 0, "Missing settled WebKit RSS")
            current = settle[-1] / 1024
            row.update(parsedBytesByPane=parsed, settledWebKitMiB=current,
                       deltaMiB=None if previous is None else current - previous)
            previous = current
        rows.append(row)
    require(report["textSeconds"] > 0 and math.isfinite(report["textSeconds"]), "Missing plain throughput")
    return {"renderer":renderer, "architecture":arch, "grid":grid, "displayMode":[int(mode[1]),int(mode[2])], "cadenceHz":hz,
            "cadenceIntervals":intervals, "cadenceSeconds":seconds, "reportedHz":reported,
            "plainMiBs":500/report["textSeconds"], "terminalExit":code, "failures":summary["failures"], "scenarios":rows}

def main(raw):
    manifest = load(raw / "control.json")
    require(manifest["control"] == "71ce65278db46ad3a4e2d8f017e4b3cf1ade0487", "Wrong product control")
    kit = load(Path(__file__).resolve().parent / "control.json")
    require(manifest == kit and hashlib.sha256((raw/"control-metrics.patch").read_bytes()).hexdigest() == kit["overlaySHA256"], "Measurement overlay mismatch")
    grader = stock_grader(raw/"bench_summary.py", kit["unchangedBlobs"]["ci/bench_summary.py"])
    batch = (raw/"run-id").read_text().strip()
    require(batch != "", "Missing capture identity")
    results = []
    bins = {}
    grids = {}
    hashes = {p: digest for digest, p in (line.split(None, 1) for line in (raw/"packages.sha256").read_text().splitlines())}
    require(set(hashes) == {"dom/tauminus-desktop","webgl/tauminus-desktop","xtask"} and all(re.fullmatch(r"[0-9a-f]{64}", h) for h in hashes.values()), "Missing build-time executable or fixture digest")
    for order, renderers in (("dom-first",("dom","webgl")),("webgl-first",("webgl","dom"))):
        for position, renderer in enumerate(renderers, 1):
            folder = raw / order / f"{position}-{renderer}"
            f = (folder/"launch.tsv").read_text().strip().split("\t")
            require(len(f) == 7 and f[:6] == [batch, kit["control"], kit["measurementTree"], order, str(position), renderer], "Wrong launch provenance")
            digest = f[6]
            require(re.fullmatch(r"[0-9a-f]{64}", digest), "Invalid executable digest")
            require(bins.setdefault(renderer,digest) == digest == hashes[renderer+"/tauminus-desktop"], "Renderer executable changed across launch orders")
            row = launch(folder, renderer, grader)
            require(grids.setdefault(renderer,row["grid"]) == row["grid"], "The same renderer changed grid across launch orders")
            if results:
                require(row["displayMode"] == results[0]["displayMode"] and row["architecture"] == results[0]["architecture"], "Incomparable display or native architecture")
            results.append(dict(order=order, position=position, executableSHA256=digest, **row))
    require(bins["dom"] != bins["webgl"], "Expected distinct DOM and automatic-renderer packages")
    print(json.dumps({"control":kit["control"],"measurementTree":kit["measurementTree"],"launches":results},indent=2))
    return int(any(r["terminalExit"] for r in results))

if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
