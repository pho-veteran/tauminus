# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Join the renderer's marked edit to its Chrome animation frame and presentation ID."""
from collections import defaultdict
import gzip
import json
from pathlib import Path
import re
import sys


def union_us(parts, left, right):
    total, last = 0, left
    for start, stop in sorted(parts):
        if stop <= last or start >= right:
            continue
        total += max(0, min(stop, right) - max(start, last))
        last = max(last, stop)
    return total


def analyze(trace, capture, samples=100):
    count = 2 * samples
    if len(capture["edits"]) != count:
        raise ValueError(f"Expected {count} retained glyphs, found {len(capture['edits'])}")
    events = trace["traceEvents"]
    marks = defaultdict(dict)
    renderer = set()
    for event in events:
        match = re.fullmatch(r"native224/(\d+)/(input|return-match|return-pending|raf-match|raf-pending|expected|after)", event["name"])
        if not match or event["ph"] not in ("I", "i", "R"):
            continue
        index, phase = int(match[1]), match[2]
        if phase in marks[index]:
            raise ValueError(f"Duplicate marker {index}/{phase}")
        marks[index][phase] = event["ts"]
        renderer.add((event["pid"], event["tid"]))
    if len(renderer) != 1 or set(marks) != set(range(count)):
        raise ValueError(f"Expected one renderer and {count} edits, found {len(renderer)} and {len(marks)}")
    pid, tid = renderer.pop()
    main = sorted((e for e in events if e["pid"] == pid and e["tid"] == tid), key=lambda e: e["ts"])
    pipeline = defaultdict(list)
    for event in events:
        if event["pid"] == pid and event["ph"] == "b" and event["name"] == "PipelineReporter":
            fields = event.get("args", {}).get("frame_reporter", {})
            if "frame_sequence" in fields and "frame_source" in fields:
                pipeline[fields["frame_source"], fields["frame_sequence"]].append(fields.get("state"))
    frames, active, presented = [], {}, defaultdict(list)
    intervals = defaultdict(list)
    functions = defaultdict(list)
    for event in main:
        name, phase, ts = event["name"], event["ph"], event["ts"]
        args = event.get("args", {})
        token = str(event.get("id2", {}).get("local"))
        if name == "AnimationFrame" and phase == "b":
            active[token] = event
        elif name == "AnimationFrame" and phase == "e" and token in active:
            begin = active.pop(token)
            frames.append((begin["ts"], ts, begin["args"]))
        elif name == "AnimationFrame::Presentation" and phase == "n" and "id" in args:
            presented[args["id"]].append((ts, args.get("begin_frame_id", {})))
        elif phase == "X" and event.get("dur", 0) > 0:
            if name == "FunctionCall":
                data = args.get("data", {})
                location = (data.get("url", ""), data.get("lineNumber", 0), data.get("columnNumber", 0))
                functions[location].append((ts, ts + event["dur"]))
            if name in ("RunTask", "FunctionCall", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "Commit", "FireAnimationFrame", "TimerFire", "ProxyMain::BeginMainFrame"):
                intervals[name].append((ts, ts + event["dur"]))
    result = []
    previous_end = -1
    for i in range(count):
        m = marks[i]
        raf_phase = [key for key in m if key.startswith("raf-")]
        return_phase = [key for key in m if key.startswith("return-")]
        if len(m) != 5 or len(raf_phase) != 1 or len(return_phase) != 1:
            raise ValueError(f"Incomplete markers for edit {i}: {list(m)}")
        start, dispatch, raf, expected, end = (m[k] for k in ("input", return_phase[0], raf_phase[0], "expected", "after"))
        if not (previous_end < start <= dispatch <= raf <= expected <= end):
            raise ValueError(f"Unordered markers for edit {i}")
        previous_end = end
        same_frame = [frame for frame in frames if frame[0] <= expected <= frame[1]]
        info = same_frame[0][2] if len(same_frame) == 1 else {}
        token = info.get("id")
        ids = info.get("animation_frame_timing_info", {}).get("begin_frame_id", {})
        presentations = [t for t, frame_id in presented.get(token, []) if t >= expected and frame_id == ids]
        origin = capture["edits"][i]
        node = capture["backendNodeIds"][origin["after"]]
        before_node = capture["backendNodeIds"][origin["before"]]
        dirty = [e for e in main if start <= e["ts"] <= expected
                 and e["name"] == "LayoutInvalidationTracking"
                 and e["args"].get("data", {}).get("nodeId") == node
                 and e["args"]["data"].get("nodeName") == "#text"
                 and e["args"]["data"].get("reason") == "Text changed"]
        # Chromium records Paint just after AnimationFrame ends. Join its renderer Commit by
        # frame sequence and require a Paint for the very document that dirtied the retained glyph.
        commits = [e for e in main if expected <= e["ts"] <= end and e["name"] == "Commit"
                   and e.get("args", {}).get("frameSeqId") == ids.get("sequence_number")]
        docs = {e["args"]["data"]["frame"] for e in dirty}
        paints = [e for e in main if len(commits) == 1 and expected <= e["ts"] <= commits[0]["ts"]
                  and e["name"] == "Paint" and e.get("args", {}).get("data", {}).get("frame") in docs]
        renderer_match = bool(origin["visible"] and dirty and paints)
        displayed = bool(renderer_match and len(presentations) == 1)

        ms = lambda t: round(t / 1000, 3)
        result.append({
            "kind": "key" if i < samples else "span", "trialIndex": i % samples,
            "glyph": origin["glyph"], "beforeNode": before_node, "glyphNode": node,
            "visible": origin["visible"], "textInvalidations": len(dirty), "documentPaints": len(paints),
            "glyphRenderer": renderer_match, "glyphPresentation": displayed,
            "paintMs": ms(paints[0]["ts"] + paints[0].get("dur", 0) - start) if paints else None,
            "commitMs": ms(commits[0]["ts"] - start) if len(commits) == 1 else None,
            "index": i, "returnMatched": return_phase[0] == "return-match", "rafMatched": raf_phase[0] == "raf-match",
            "inputUs": start, "dispatchMs": ms(dispatch - start), "firstRafMs": ms(raf - start),
            "expectedMs": ms(expected - start), "postRafMs": ms(end - raf), "afterMs": ms(end - start),
            "animationId": token, "beginFrameId": ids,
            "presentationMs": ms(presentations[0] - start) if len(presentations) == 1 else None,
            "pipelineStates": pipeline.get((ids.get("source_id"), ids.get("sequence_number")), []),
            "postRafMainMs": {name: ms(union_us(parts, raf, end)) for name, parts in intervals.items()},
            "postRafFunctions": [
                {"url": location[0], "line": location[1], "column": location[2], "durationMs": ms(duration)}
                for location, parts in functions.items() if (duration := union_us(parts, raf, end))
            ],
            "preRafTaskMs": ms(union_us(intervals["RunTask"], start, raf)),
        })
    def summarize(rows):
        def p95(values):
            values = sorted(v for v in values if v is not None)
            return values[(95 * len(values) + 99) // 100 - 1] if values else None
        rank = sorted(rows, key=lambda r: r["afterMs"])[(95 * len(rows) + 99) // 100 - 1]
        matched = [r for r in rows if r["glyphPresentation"]]
        return {
            "n": len(rows), "visible": sum(r["visible"] for r in rows),
            "textInvalidation": sum(bool(r["textInvalidations"]) for r in rows),
            "renderer": sum(r["glyphRenderer"] for r in rows),
            "presentation": len(matched),
            "p95": {k: p95(r[k] for r in rows) for k in ("dispatchMs", "firstRafMs", "afterMs")},
            "matchedP95": {k: p95(r[k] for r in matched) for k in ("paintMs", "commitMs", "presentationMs")},
            "rank95": {k: rank[k] for k in ("index", "glyphPresentation", "dispatchMs", "firstRafMs", "afterMs",
                                            "paintMs", "commitMs", "presentationMs", "postRafMainMs")},
        }
    keys, spans = summarize(result[:samples]), summarize(result[samples:])
    paired = [a["trialIndex"] for a, b in zip(result[:samples], result[samples:])
              if a["glyphPresentation"] and b["glyphPresentation"]]
    key_rank = keys["rank95"]["index"]
    control_at_key_rank = result[samples + key_rank]
    return {"renderer": [pid, tid], "key": keys, "control": spans,
            "pairedCadenceIndices": paired,
            "controlAtKeyRank": {k: control_at_key_rank[k] for k in
                                 ("trialIndex", "glyphPresentation", "firstRafMs", "afterMs", "paintMs",
                                  "commitMs", "presentationMs")},
            "rank95": result[key_rank], "edits": result}


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    samples = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    capture = json.loads((directory / "native-editor-capture.json").read_text(encoding="utf8"))
    with gzip.open(directory / "native-editor-trace.json.gz", "rt", encoding="utf8") as stream:
        data = analyze(json.load(stream), capture, samples)
    (directory / "native-editor-frames.json").write_text(json.dumps(data, indent=2), encoding="utf8")
    print(json.dumps({k: data[k] for k in ("key", "control")}, indent=2))
    if not all(data[k]["presentation"] for k in ("key", "control")):
        raise SystemExit("No exact visible glyph-to-presentation match for both workloads")
