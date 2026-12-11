# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Decode #795 receipts and cross-check the retained key timings against the official report."""
import argparse
import json
import math
import statistics
import sys
from pathlib import Path


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def decode(log, report, cohort):
    surface = None
    series = {"keys": [], "cadence": []}
    for line in log.splitlines():
        if not line.startswith("ADR0041-795 "):
            continue
        record = json.loads(line.removeprefix("ADR0041-795 "))
        kind = record["kind"]
        if kind == "surface":
            if surface is not None:
                raise ValueError("duplicate renderer receipt")
            surface = record
            continue
        values = record["values"]
        if (record["offset"] != len(series[kind]) or not isinstance(values, list)
                or not 0 < len(values) <= 20 or not all(finite(n) for n in values)):
            raise ValueError(f"missing, duplicate or malformed {kind} chunk")
        series[kind].extend(values)
    if not surface or surface["requested"] != ("dom" if cohort == "mac-dom" else "auto"):
        raise ValueError("requested renderer receipt missing")
    for bound in ("before", "after"):
        for pane in ("neighbour", "quiet"):
            observed = surface[bound][pane]
            if observed["renderer"] not in ("webgl", "dom") or min(observed["rows"], observed["cols"]) <= 0:
                raise ValueError(f"unknown renderer or grid at {bound}/{pane}")
            if observed["renderer"] == "webgl" and observed["contextLost"] is not False:
                raise ValueError(f"no healthy WebGL context at {bound}/{pane}")
        if cohort == "mac-dom" and any(surface[bound][p]["renderer"] != "dom" for p in ("quiet", "neighbour")):
            raise ValueError("forced DOM did not mount")
        if cohort == "windows-physical":
            measured = surface[bound]["neighbour"]
            if measured["renderer"] != "webgl" or "RTX 5070" not in (measured["adapter"] or ""):
                raise ValueError(f"RTX 5070 unavailable from neighbour at {bound}; retain trial separately")
    keys = series["keys"]
    official = report["editor"]["keys"]
    if len(keys) != 100 or official["n"] != 100 or min(keys) < 0:
        raise ValueError("expected the 100 gated key durations")
    ranked = sorted(keys)
    if any(ranked[index] != official[name] for name, index in
           (("p50", 49), ("p95", 94), ("p99", 98), ("max", 99))):
        raise ValueError("per-edit receipts disagree with stock nearest-rank statistics")
    opened = surface["open"]
    phases = [opened[key] for key in ("bytesAt", "visibleFrameAt", "postFrameTaskAt")]
    if not all(map(finite, phases)) or phases != sorted(phases) or phases[-1] - phases[0] != report["editor"]["openMs"]:
        raise ValueError("open witness timings disagree with the gated first open")
    stamps = series["cadence"]
    if not 2 <= len(stamps) <= 121:
        raise ValueError("idle animation-frame timestamp series missing")
    intervals = [b - a for a, b in zip(stamps, stamps[1:])]
    median = statistics.median(intervals)
    if median <= 0:
        raise ValueError("idle animation-frame cadence unreadable")
    return {"surface": surface, "keyDurationsMs": keys, "openMs": report["editor"]["openMs"],
            "idleRafTimestampsMs": stamps, "idleRafIntervalsMs": intervals,
            "medianIdleRafIntervalMs": median, "medianIdleRafHz": 1000 / median}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path)
    parser.add_argument("cohort", choices=("windows-physical", "ubuntu-auto", "mac-auto", "mac-dom", "windows-hosted-warp"))
    args = parser.parse_args()
    try:
        raw = decode((args.trial / "report.json.log").read_text(encoding="utf-8"),
                     json.loads((args.trial / "report.json").read_text(encoding="utf-8")),
                     args.cohort)
    except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
        sys.exit(f"Receipt incomplete: {exc}")
    (args.trial / "editor-raw.json").write_text(json.dumps(raw, indent=2, allow_nan=False) + "\n",
                                                encoding="utf-8")
    print("100 gated inputs match the official summary; renderer, open and idle cadence receipts decoded.")
