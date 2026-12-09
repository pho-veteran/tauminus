# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Follow the edited glyph's commit through WebView2's reported presentation."""

import argparse
from collections import Counter, defaultdict
import gzip
import json
import math
from pathlib import Path


class MissingEvidence(ValueError):
    pass


def only(items, label):
    items = list(items)
    if len(items) != 1:
        raise MissingEvidence(label)
    return items[0]


def require(condition, label):
    if not condition:
        raise MissingEvidence(label)


def end(event):
    return event["ts"] + event.get("dur", 0)


def p95(values):
    values = sorted(v for v in values if v is not None)
    return values[math.ceil(len(values) * 0.95) - 1] if values else None


def complete_pipelines(events, renderer):
    """Nest the compositor stage events under their own reporter and track."""
    active = {}
    reports = defaultdict(list)
    for e in sorted(events, key=lambda v: v["ts"]):
        if e["pid"] != renderer or not e.get("id2") or e["ph"] not in ("b", "e"):
            continue
        if not e["cat"].startswith("cc,benchmark"):
            continue
        track = e["tid"], tuple(e["id2"].items())
        if e["name"] == "PipelineReporter":
            if e["ph"] == "b":
                if track in active:
                    raise ValueError("overlapping pipeline reporter")
                active[track] = (e, defaultdict(list))
            elif track in active:
                begin, stages = active.pop(track)
                info = begin["args"]["frame_reporter"]
                key = info.get("frame_source"), info.get("frame_sequence"), info.get("layer_tree_host_id")
                reports[key].append((begin, stages, e["ts"]))
        elif track in active:
            active[track][1][e["name"], e["ph"]].append(e["ts"])
    return reports


def analyze(events, capture, prior):
    pid, tid = prior["renderer"]
    main = sorted((e for e in events if (e["pid"], e["tid"]) == (pid, tid)), key=lambda e: e["ts"])
    by_name = defaultdict(list)
    dirty = defaultdict(list)
    frames = defaultdict(list)
    running = {}
    completed = {}
    presentations = defaultdict(list)
    marks = {}
    for e in main:
        name, args = e["name"], e.get("args", {})
        by_name[name].append(e)
        if name.startswith("native224/"):
            marks[name] = e["ts"]
        elif name == "LayoutInvalidationTracking":
            data = args["data"]
            if data.get("reason") == "Text changed" and data.get("nodeName") == "#text":
                dirty[data["nodeId"]].append(e)
        elif name == "AnimationFrame" and e.get("id2"):
            track = tuple(e["id2"].items())
            if e["ph"] == "b":
                frames[args["id"]].append(e)
                running[track] = args["id"]
            elif e["ph"] == "e" and track in running:
                completed[running.pop(track)] = e["ts"]
        elif name == "AnimationFrame::Presentation" and e["ph"] == "n":
            presentations[args["id"]].append(e)

    graphics = defaultdict(list)
    displayed = set()
    for e in events:
        if e["name"] == "Display::FrameDisplayed":
            displayed.add((e["pid"], e["ts"]))
        if e["name"] == "Graphics.Pipeline":
            data = e.get("args", {}).get("chrome_graphics_pipeline", {})
            for key in ("display_trace_id", "surface_frame_trace_id"):
                if key in data:
                    graphics[data["step"], key, data[key]].append(e)
    pipelines = complete_pipelines(events, pid)

    def resolve(row):
        index = row["index"]
        start = row["inputUs"]
        ready = start + round(row["expectedMs"] * 1000)
        after = start + round(row["afterMs"] * 1000)
        for suffix, at in (("input", start), ("expected", ready), ("after", after)):
            require(marks.get(f"native224/{index}/{suffix}") == at, "input and frame marks")
        origin = capture["edits"][index]
        node = capture["backendNodeIds"][origin["after"]]
        require(origin["visible"] and node > 0 and node == row["glyphNode"], "visible retained glyph")
        require(row["rafMatched"] and origin["glyph"] == row["glyph"], "expected glyph and document")
        doc = only({e["args"]["data"]["frame"] for e in dirty[node] if start <= e["ts"] <= ready}, "text node invalidation")
        token = row["animationId"]
        frame = only(frames[token], "animation token")
        frame_id = row["beginFrameId"]
        require(frame["args"]["animation_frame_timing_info"]["begin_frame_id"] == frame_id
                and frame["ts"] <= ready <= completed.get(token, -1), "input animation frame")
        seq, source = frame_id["sequence_number"], frame_id["source_id"]
        commit = only((e for e in by_name["Commit"] if e["ph"] == "X" and ready <= e["ts"] <= after
                       and e["args"].get("frameSeqId") == seq), "renderer commit")
        paints = [e["args"]["data"].get("nodeName", "") for e in by_name["Paint"] if e["ph"] == "X"
                  and e["args"].get("data", {}).get("frame") == doc and ready <= e["ts"] <= end(e) <= commit["ts"]]
        if row["kind"] == "key":
            require(any("cm-scroller" in name for name in paints), "editor scroller paint")
        else:
            require(any(name == "#document" or "tm-editor" in name for name in paints), "span paint")

        related = pipelines[source, seq, commit["args"]["layerTreeId"]]
        full = []
        for begin, stages, finish in related:
            info = begin["args"]["frame_reporter"]
            if info.get("state") != "STATE_PRESENTED_ALL" or any(info.get(k) for k in
                    ("has_missing_content", "checkerboarded_needs_raster", "checkerboarded_needs_record")):
                continue
            starts = stages["Commit", "b"]
            if len(starts) == 1 and commit["ts"] <= starts[0] <= end(commit) + 2:
                full.append((begin, stages, finish))
        begin, stages, finish = only(full, "full pipeline for glyph commit")
        activation = only(stages["Activation", "b"], "commit activation")
        submit = only(stages["SubmitCompositorFrameToPresentationCompositorFrame", "b"], "compositor submission")
        presented = only((e for e in presentations[token] if e["id2"] == frame["id2"] and e["ts"] == finish
                          and e["args"]["begin_frame_id"]["source_id"] == source), "animation presentation")
        delivery = presented["args"]["begin_frame_id"]["sequence_number"]
        display_id = begin["args"]["frame_reporter"]["display_trace_id"]
        aggregate, swap, swapped = [only(graphics[step, "display_trace_id", display_id], step) for step in
                                    ("STEP_SURFACE_AGGREGATION", "STEP_SEND_BUFFER_SWAP", "STEP_FINISH_BUFFER_SWAP")]
        require(aggregate["pid"] == swap["pid"] == swapped["pid"] and (swapped["pid"], finish) in displayed,
                "display presentation")
        require(activation <= submit <= aggregate["ts"] <= swap["ts"] <= swapped["ts"] <= finish, "swap chronology")
        joined = []
        for surface in aggregate["args"]["chrome_graphics_pipeline"].get("aggregated_surface_frame_trace_ids", []):
            sent = [e for e in graphics["STEP_SUBMIT_COMPOSITOR_FRAME", "surface_frame_trace_id", surface]
                    if e["pid"] == pid and e["tid"] == begin["tid"] and activation <= e["ts"] <= aggregate["ts"]]
            if len(sent) != 1:
                continue
            got = [e for e in graphics["STEP_RECEIVE_COMPOSITOR_FRAME", "surface_frame_trace_id", surface]
                   if e["pid"] == aggregate["pid"] and sent[0]["ts"] <= e["ts"] <= aggregate["ts"]]
            admitted = [e for e in graphics["STEP_RECEIVE_BEGIN_FRAME", "surface_frame_trace_id", surface] if
                        e["pid"] == pid and e["ts"] <= sent[0]["ts"] and
                        e["args"]["chrome_graphics_pipeline"].get("frame_sequence") == delivery]
            if len(got) == len(admitted) == 1:
                joined.append(surface)
        surface = only(joined, "received surface aggregated under this display ID")
        updates = [e for e in by_name["LayerTreeHost::DoUpdateLayers"] if e["ph"] == "X"
                   and commit["ts"] <= e["ts"] <= end(e) <= end(commit)]
        commit_reads = [e for e in by_name["GLES2::ReadPixels"] if e["ph"] == "X"
                        and commit["ts"] <= e["ts"] <= end(e) <= end(commit)]
        reads = [e for e in commit_reads if any(u["ts"] <= e["ts"] <= end(e) <= end(u) for u in updates)]
        return {
            "display": display_id, "surface": surface, "sequenceDelta": delivery - seq,
            "presentationMs": round((finish - start) / 1000, 3),
            "activationToSubmitMs": round((submit - activation) / 1000, 3),
            "commitReadbacks": len(commit_reads),
            "commitReadbackMs": round(sum(e["dur"] for e in commit_reads) / 1000, 3),
            "readbacks": len(reads) if updates else None,
            "readbackMs": round(sum(e["dur"] for e in reads) / 1000, 3) if updates else None,
        }

    rows = []
    for row in prior["edits"]:
        sample = {"index": row["index"], "kind": row["kind"]}
        try:
            sample.update(resolve(row))
        except MissingEvidence as exc:
            sample["missing"] = str(exc)
        rows.append(sample)
    groups = {}
    for kind in ("key", "span"):
        subset = [r for r in rows if r["kind"] == kind]
        good = [r for r in subset if "missing" not in r]
        groups[kind] = {
            "inputs": len(subset), "matched": len(good),
            "presentationP95Ms": p95(r["presentationMs"] for r in good),
            "activationToSubmitP95Ms": p95(r["activationToSubmitMs"] for r in good),
            "readbackAudited": sum(r["readbacks"] is not None for r in good),
            "commitsWithAnyReadback": sum(r["commitReadbacks"] > 0 for r in good),
            "anyReadbackP95Ms": p95(r["commitReadbackMs"] for r in good),
            "commitsWithReadback": sum(bool(r["readbacks"]) for r in good),
            "readbackP95Ms": p95(r["readbackMs"] for r in good),
            "refreshOffsets": dict(Counter(r["sequenceDelta"] for r in good)),
            "missing": dict(Counter(r["missing"] for r in subset if "missing" in r)),
        }
    return {"groups": groups, "samples": rows}


def read(directory):
    def load(name):
        return json.loads((directory / name).read_text(encoding="utf-8-sig"))
    with gzip.open(directory / "native-editor-trace.json.gz", "rt", encoding="utf8") as stream:
        trace = json.load(stream)
    result = analyze(trace["traceEvents"], load("native-editor-capture.json"), load("native-editor-frames.json"))
    result["gpuAdapter"] = trace["metadata"]["gpu-gl-renderer"]
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    outcome = read(args.directory)
    (args.directory / "native-editor-presentation.json").write_text(json.dumps(outcome, indent=2), encoding="utf8")
    print(json.dumps(outcome["groups"], indent=2))
    if any(group["matched"] == 0 for group in outcome["groups"].values()):
        raise SystemExit("No displayed glyph or control could be attributed")
