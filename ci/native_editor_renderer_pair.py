# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Compare the baseline and candidate automatic Windows renderer at a fixed grid size."""

from copy import deepcopy
import json
from pathlib import Path
import re
import sys

from bench_editor import measure

ORDER = ("1-control", "2-candidate", "3-candidate", "4-control")
PHASES = ("start", "beforeFlood", "afterFlood", "beforeTrace", "end")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def surface(data, requested):
    check(data["requested"] == "auto", "automatic product selection")
    check(data["paneGrids"] == [[32, 16]] * 4, "four fixed native PTYs and xterms")
    candidate = requested == "candidate"
    check(data["phoneSelectors"] == {"declared": 5, "active": 0 if candidate else 5}, "active phone-frame selectors")
    actual = "dom" if candidate else "webgl"
    for phase in PHASES:
        snapshot = data[phase]
        check(snapshot["renderer"] == actual, f"{phase} actual renderer")
        check((snapshot["cols"], snapshot["rows"]) == (32, 16), "fixed 32 by 16 grid")
        check(snapshot == data["start"], "neighbouring renderer or grid changed during the trial")
    check(type(data["parsedBytes"]) is int and data["parsedBytes"] >= 100 * 1024**2, "incomplete PTY bytes")
    return data["start"]


def redraw(window):
    check(window["source"] == "xterm" and type(window["frames"]) is int and window["frames"] > 0, "actual xterm redraws")
    check(window["durationMs"] > 0 and 0 <= window["droppedShare"] <= 1, "invalid redraw window")
    return window["frames"]


def rank_bounds(values):
    """Possible 95th observation of 100 when the unmatched durations are unknown."""
    ordered = sorted(values)
    missing = 100 - len(ordered)
    return [ordered[94 - missing] if missing < 95 else 0, ordered[94] if len(ordered) >= 95 else None]


def check_trial(directory, head):
    label = directory.name
    requested = label.split("-")[1]
    report = load(directory / "report.json")
    terminal_summary = load(directory / "summary.json")
    digest = (directory / "binary.txt").read_text(encoding="utf-8-sig").strip().upper()
    check(re.fullmatch("[A-F0-9]{64}", digest), "release executable SHA-256")
    check((directory / "revisions.txt").read_text(encoding="utf-8-sig").strip() == head, "source revision")
    adj = surface(report["editorSurface"], requested)
    gate = report["editor"]
    check(not gate.get("errors") and gate["keys"]["n"] == 100, "100 official inputs")
    frames = load(directory / "native-editor-frames.json")
    capture = load(directory / "native-editor-capture.json")
    presented = load(directory / "native-editor-presentation.json")
    check("Microsoft Basic Render Driver" in presented["gpuAdapter"], "Windows software rendering adapter")
    check(not capture["trace"]["dataLossOccurred"] and capture["bytes"] == (directory / "native-editor-trace.json.gz").stat().st_size, "complete trace")
    check(len(capture["edits"]) == len(frames["edits"]) == len(presented["samples"]) == 200, "diagnostic count")
    for i, (source, edit, shown) in enumerate(zip(capture["edits"], frames["edits"], presented["samples"])):
        kind = "key" if i < 100 else "span"
        char = "x" if i < 100 else str(i % 10)
        check(edit["index"] == shown["index"] == i and edit["kind"] == shown["kind"] == kind, "input order")
        check(source["visible"] and edit["visible"] and edit["rafMatched"] and source["glyph"] == edit["glyph"] == char, "visible glyph and document")
    groups = {}
    for kind in ("key", "span"):
        result = presented["groups"][kind]
        good = [r["presentationMs"] for r in presented["samples"] if r["kind"] == kind and "missing" not in r]
        check(result["inputs"] == 100 and result["matched"] == len(good) > 0, "visible presentation coverage")
        groups[kind] = {**result, "boundsForAll100Ms": rank_bounds(good), "redraws": redraw(capture["redraws"][kind])}
    return {"trial": label, "requested": requested, **adj, "binary": digest, "head": head,
            "coldStartMs": terminal_summary["coldStartMs"], "terminalFailures": terminal_summary["failures"],
            "browser": report["userAgent"], "reportGrid": report["grid"], "inputs": gate["keys"]["n"],
            "gpuAdapter": presented["gpuAdapter"], "viewport": report["editorSurface"]["viewport"], "phoneSelectors": report["editorSurface"]["phoneSelectors"],
            "officialKeyP95Ms": gate["keys"]["p95"], "parsedBytes": report["editorSurface"]["parsedBytes"],
            "typingRedraws": redraw(gate["typing"]), "floodRedraws": redraw(gate["cat"]), "trace": groups,
            "status": load(directory / "status.json"), "editorGates": {row[0]: row[-1] for row in measure(report)}}


def same_setup(trials):
    check([t["trial"] for t in trials] == list(ORDER), "forward and reverse trial order")
    check(all(t["reportGrid"] == {"cols": 32, "rows": 16} for t in trials), "quiet terminal grid")
    check(trials[0]["binary"] == trials[3]["binary"] != trials[1]["binary"] == trials[2]["binary"], "ABBA release executable hashes")
    for field in ("head", "browser", "cols", "rows", "reportGrid", "viewport", "gpuAdapter"):
        check(all(t[field] == trials[0][field] for t in trials), f"a trial changed {field}")


def self_test():
    snap = {"renderer": "webgl", "cols": 32, "rows": 16}
    original = {"requested": "auto", "parsedBytes": 100 * 1024**2, **{k: snap.copy() for k in PHASES}}
    original["phoneSelectors"] = {"declared": 5, "active": 5}
    original["paneGrids"] = [[32, 16]] * 4
    assert surface(original, "control") == snap
    wrong_css = {**original, "phoneSelectors": {"declared": 5, "active": 0}}
    try:
        surface(wrong_css, "control")
    except ValueError:
        pass
    else:
        raise AssertionError("accepted a different CSS treatment")
    for phase, field, value in [("start", "renderer", "dom"), ("afterFlood", "cols", 34), ("end", "rows", 0)]:
        bad = deepcopy(original)
        bad[phase][field] = value
        try:
            surface(bad, "control")
        except ValueError:
            continue
        raise AssertionError("accepted a renderer or grid mismatch")
    bad = {**original, "parsedBytes": original["parsedBytes"] - 1}
    try:
        surface(bad, "control")
    except ValueError:
        pass
    else:
        raise AssertionError("accepted short transfer")
    trials = [{"trial": name, "binary": ("0" if "control" in name else "1") * 64, "head": "a" * 40, "browser": "WebView2", "gpuAdapter": "Microsoft Basic Render Driver",
               "cols": 32, "rows": 16, "viewport": [1024, 768], "reportGrid": {"cols": 32, "rows": 16}} for name in ORDER]
    same_setup(trials)
    trials[-1]["binary"] = "1" * 64
    try:
        same_setup(trials)
    except ValueError:
        pass
    else:
        raise AssertionError("accepted different executables")
    assert rank_bounds(list(range(99))) == [93, 94] and rank_bounds(list(range(94))) == [88, None]
    print("Renderer, geometry, complete transfer, binary identity and missing-presentation bounds checked.")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    else:
        root, head = Path(sys.argv[1]), sys.argv[2]
        trials = [check_trial(root / name, head) for name in ORDER]
        differences = []
        try:
            same_setup(trials)
        except ValueError as error:
            differences.append(str(error))
        (root / "renderer-comparison.json").write_text(json.dumps({"trials": trials, "errors": differences}, indent=2), encoding="utf8")
        if differences:
            raise ValueError(differences)
        for t in trials:
            k = t["trace"]["key"]
            print(t["trial"], t["renderer"], "key p95", t["officialKeyP95Ms"], "presentation p95",
                  k["presentationP95Ms"], "matched", k["matched"], "GPU readbacks", k["commitsWithReadback"])
