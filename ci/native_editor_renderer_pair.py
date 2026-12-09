# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Check that four native trials differ in the requested terminal renderer."""

from copy import deepcopy
import json
from pathlib import Path
import re
import sys

from bench_editor import measure

ORDER = ("1-auto", "2-dom", "3-dom", "4-auto")
PHASES = ("start", "beforeFlood", "afterFlood", "beforeTrace", "end")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def surface(data, requested):
    check(data["requested"] == requested, "requested renderer")
    actual = "webgl" if requested == "auto" else "dom"
    for phase in PHASES:
        snapshot = data[phase]
        check(snapshot["renderer"] == actual, f"{phase} actual renderer")
        check(all(type(snapshot[k]) is int and snapshot[k] > 0 for k in ("cols", "rows")), "grid")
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
    digest = (directory / "binary.txt").read_text(encoding="utf-8-sig").strip().upper()
    check(re.fullmatch("[A-F0-9]{64}", digest), "release executable SHA-256")
    check((directory / "revisions.txt").read_text(encoding="utf-8-sig").strip() == head, "source revision")
    adj = surface(report["editorSurface"], requested)
    gate = report["editor"]
    check(not gate.get("errors") and gate["keys"]["n"] == 100, "100 official inputs")
    frames = load(directory / "native-editor-frames.json")
    capture = load(directory / "native-editor-capture.json")
    presented = load(directory / "native-editor-presentation.json")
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
            "browser": report["userAgent"], "reportGrid": report["grid"], "inputs": gate["keys"]["n"],
            "officialKeyP95Ms": gate["keys"]["p95"], "parsedBytes": report["editorSurface"]["parsedBytes"],
            "typingRedraws": redraw(gate["typing"]), "floodRedraws": redraw(gate["cat"]), "trace": groups,
            "status": load(directory / "status.json"), "editorGates": {row[0]: row[-1] for row in measure(report)}}


def same_setup(trials):
    check([t["trial"] for t in trials] == list(ORDER), "ABBA trial order")
    for field in ("binary", "head", "browser", "cols", "rows", "reportGrid"):
        check(all(t[field] == trials[0][field] for t in trials), f"a trial changed {field}")


def self_test():
    snap = {"renderer": "webgl", "cols": 35, "rows": 16}
    original = {"requested": "auto", "parsedBytes": 100 * 1024**2, **{k: snap.copy() for k in PHASES}}
    assert surface(original, "auto") == snap
    for phase, field, value in [("start", "renderer", "dom"), ("afterFlood", "cols", 34), ("end", "rows", 0)]:
        bad = deepcopy(original)
        bad[phase][field] = value
        try:
            surface(bad, "auto")
        except ValueError:
            continue
        raise AssertionError("accepted a renderer or grid mismatch")
    bad = {**original, "parsedBytes": original["parsedBytes"] - 1}
    try:
        surface(bad, "auto")
    except ValueError:
        pass
    else:
        raise AssertionError("accepted short transfer")
    trials = [{"trial": name, "binary": "0" * 64, "head": "a" * 40, "browser": "WebView2",
               "cols": 35, "rows": 16, "reportGrid": {"cols": 35, "rows": 16}} for name in ORDER]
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
        same_setup(trials)
        (root / "renderer-comparison.json").write_text(json.dumps(trials, indent=2), encoding="utf8")
        for t in trials:
            k = t["trace"]["key"]
            print(t["trial"], t["renderer"], "key p95", t["officialKeyP95Ms"], "presentation p95",
                  k["presentationP95Ms"], "matched", k["matched"], "GPU readbacks", k["commitsWithReadback"])
