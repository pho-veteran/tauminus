# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Collect both post-gate editor control passes from the native shell log."""
import json
import math
import re
import sys
from pathlib import Path


def collect(directory):
    parts = []
    expected = None
    for line in (directory / "report.json.log").read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\S+ editor-trace (\d+)/(\d+) (.*)$", line)
        if match:
            index, count = map(int, match.groups()[:2])
            if index != len(parts) + 1 or expected not in (None, count):
                raise ValueError(f"Out-of-order trace at piece {index}/{count}")
            expected = count
            parts.append(match[3])
    if len(parts) != expected:
        raise ValueError(f"Read {len(parts)} of {expected} editor trace pieces")
    trace = json.loads("".join(parts))
    (directory / "editor-diagnostics.json").write_text(
        json.dumps(trace, indent=2) + "\n", encoding="utf-8"
    )
    return trace


def validate(trace, editor):
    for name in ("coldOpen", "continuousWarmOpen", "onDemandWarmOpen"):
        offsets = trace[name]["offsets"]
        stages = [offsets[k] for k in ("chunkRequested", "chunkReady", "documentStarted",
                  "documentCreated", "mountStarted", "mountReturned", "firstMatchingFrame",
                  "receiver")]
        if not (stages[0] <= 0 <= stages[1] and all(map(math.isfinite, stages))
                and stages == sorted(stages)):
            raise ValueError(f"{name} has unordered or invalid timing marks: {offsets}")
    if trace["coldOpen"]["offsets"]["receiver"] != editor["openMs"]:
        raise ValueError("The cold trace and gated open have different receivers")
    for mode, summary in (("continuous", editor["frameControl"]),
                          ("onDemand", trace["onDemandSummary"])):
        samples = trace[mode + "Samples"]
        edits, spans = samples["edits"], samples["spanMs"]
        if len(edits) != 100 or len(spans) != 100:
            raise ValueError(f"{mode} has {len(edits)} edits and {len(spans)} span mutations")
        for row in edits:
            if not 0 <= row["dispatchMs"] <= row["microtaskMs"] <= row["firstFrameMs"] <= row["totalMs"]:
                raise ValueError(f"{mode} has unordered edit observations: {row}")
        for data, result in (([e["totalMs"] for e in edits], summary["atP95"]["totalMs"]),
                             (spans, summary["spanP95Ms"])):
            if not math.isclose(sorted(data)[94], result, abs_tol=0.006):
                raise ValueError(f"{mode} raw samples disagree with the summarized p95")


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    trace = collect(directory)
    editor = json.loads((directory / "report.json").read_text(encoding="utf-8"))["editor"]
    validate(trace, editor)
    for name in ("coldOpen", "continuousWarmOpen", "onDemandWarmOpen"):
        print(name, json.dumps(trace[name]))
    for mode, summary in (("continuous", editor["frameControl"]), ("onDemand", trace["onDemandSummary"])):
        print(mode, json.dumps(summary))
