# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Report the stages of the first measured document open from one native trial."""
import json
import math
from pathlib import Path
import sys

out = Path(sys.argv[1])
editor = json.loads((out / "report.json").read_text(encoding="utf-8"))["editor"]
first = editor["firstOpen"]
stages = first["msFromBytes"]
ordered = ["fileAndModuleReady", "language/plain", "decodeStart", "decoded", "documentStart",
           "documentCreated", "statePublished", "mountStart", "mounted", "firstVisibleFrame",
           "postFrameTask"]
if (first["path"], first["lines"], first["receivedBytes"]) != ("generated.txt", 50_000, 538_893):
    raise ValueError("wrong first-open fixture")
if "grammarRequested" in stages or any(not math.isfinite(x) or x < 0 for x in stages.values()):
    raise ValueError("unexpected grammar or timestamp")
for previous, following in zip(ordered, ordered[1:]):
    if stages[previous] > stages[following]:
        raise ValueError(f"out-of-order phases: {previous}, {following}")
if max(stages["bytesReady"], stages["editorModuleReady"]) > stages["fileAndModuleReady"]:
    raise ValueError("file and editor did not both resolve")
if abs(stages["postFrameTask"] - editor["openMs"]) > 0.0001:
    raise ValueError("breakdown did not come from the gated first open")
summary = {
    "file": first["path"], "lines": first["lines"], "bytes": first["receivedBytes"],
    "openMs": editor["openMs"], "msFromBytes": stages,
    "decodeMs": stages["decoded"] - stages["decodeStart"],
    "documentCreationMs": stages["documentCreated"] - stages["documentStart"],
    "mountMs": stages["mounted"] - stages["mountStart"],
    "mountFinishToVisibleFrameMs": stages["firstVisibleFrame"] - stages["mounted"],
    "visibleFrameToPostFrameTaskMs": stages["postFrameTask"] - stages["firstVisibleFrame"],
}
rendered = json.dumps(summary, indent=2, ensure_ascii=False)
print(rendered)
(out / "first-open.json").write_text(rendered + "\n", encoding="utf-8")
