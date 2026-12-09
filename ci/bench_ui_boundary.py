# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

"""Regrade each run and join the measured echo to both native UI markers."""
import argparse
import contextlib
import io
import json
import re
import shutil
import tempfile
from pathlib import Path

import bench_summary

NUMBER = r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?"

def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def phase_bounds(dispatch, lower, upper, callback, offset):
    if offset is None:
        return None
    low, high = offset
    assert dispatch <= lower <= upper
    return {"dispatchToNativeUiMs": [lower-dispatch, upper-dispatch],
            "nativeUiToWebCallbackMs": [callback-upper-high, callback-lower-low]}

def analyze(folder, enabled):
    raw = load(folder / "report.json")
    archived = load(folder / "summary.json")
    with tempfile.TemporaryDirectory() as tmp:
        destination = Path(tmp)
        for filename in ("report.json", "samples.csv", "launched_ms"):
            shutil.copyfile(folder / filename, destination / filename)
        with contextlib.redirect_stdout(io.StringIO()):
            terminal_exit = bench_summary.main(destination, system="Darwin", require_animated_spinner=True)
        assert load(destination / "summary.json") == archived
        assert int((folder / "terminal.exit").read_text()) == terminal_exit
    assert raw["renderersAtStart"] == raw["renderersAtEnd"] == ["webgl"] * 4
    assert raw["spinnerMode"] == "animated" and raw["reducedMotionRequested"] is True
    cadence = re.search(r"Native display-link cadence: ([\d.]+) Hz", (folder / "display-power.txt").read_text())
    assert cadence and 59.5 <= float(cadence[1]) <= 60.5
    clean = re.sub(r"\x1b\[[0-9;]*m", "", (folder / "app.log").read_text(encoding="utf-8"))
    mark = r" channel=(\d+) index=(\d+)"
    ns = r" native_ms=(" + NUMBER + r")(?=\s|$)"
    def events(label):
        return {(int(i), int(j)): float(t) for i, j, t in re.findall(
            re.escape(label) + r" sequence=(\d+) index=(\d+)" + ns, clean)}
    entered = events("bench quiet input entered")
    written = events("bench quiet PTY write returned")
    read = events("bench quiet PTY echo read")
    assert set(entered) == set(written) == set(read)
    dispatch = {(int(i), int(j)): float(t) for i, j, t in re.findall("bench echo dispatch" + mark + ns, clean)}
    marks = re.findall("bench echo UI bracket" + mark + r" lower_ms=(" + NUMBER + r") upper_ms=(" + NUMBER + r")(?=\s|$)", clean)
    ui = {(int(c),int(i)):(float(a),float(b)) for c,i,a,b in marks}
    assert len(ui) == len(marks) and bool(ui) == enabled
    clocks = {int(s): (int(ch),float(t)) for ch,s,t in re.findall(r"bench echo calibration channel=(\d+) sequence=(\d+)" + ns, clean)}
    assert len(clocks) == 10
    records = (folder / "report.json.log").read_text(encoding="utf-8").splitlines()
    phases = [json.loads(line.split(" timing: ", 1)[1]) for line in records if " timing: " in line]
    parsed = [json.loads(line.split(" done: ", 1)[1])["parsedBytes"] for line in records if "yes round " in line and " done: " in line]
    assert len(parsed) == 3 and all(len(v) == 3 and min(v) > 0 for v in parsed)
    result = []
    for scenario, phase in zip(raw["scenarios"][2:], phases, strict=True):
        start, end = phase["clockStart"], phase["clockEnd"]
        assert start["channel"] == end["channel"]
        for stamp in (start, end):
            assert clocks[stamp["sequence"]][0] == stamp["channel"]
        lo = max(stamp["before"]-clocks[stamp["sequence"]][1] for stamp in (start,end))
        hi = min(stamp["after"]-clocks[stamp["sequence"]][1] for stamp in (start,end))
        offset = (lo,hi) if lo <= hi else None
        def join(key):
            assert not key["ambiguous"] and key["rendered"]
            identity = start["sequence"], key["index"]
            msg = (start["channel"], key["echoMessageIndex"])
            begin, driver, seen, sent = entered[identity], written[identity], read[identity], dispatch[msg]
            assert begin <= driver and begin <= seen <= sent
            item={"index":key["index"],"latencyMs":key["latencyMs"],"commandToWriteMs":driver-begin,"commandToReadMs":seen-begin,
                  "readToDispatchMs":sent-seen,"inputToReceiptMs":key["echoOutputAt"]-key["inputAt"],"receiptToParseMs":key["echoParsedAt"]-key["echoOutputAt"],
                  "parseToRenderMs":key["finishedAt"]-key["echoParsedAt"]}
            if enabled:
                lower,upper = ui[msg]
                callback,invoke = key["callbackAt"],key["invokeAt"]
                assert invoke is not None and callback is not None
                assert key["inputAt"] <= invoke <= callback <= key["echoOutputAt"]
                assert sent <= lower <= upper
                item.update(inputToInvokeMs=invoke-key["inputAt"],invokeToCommandMs=([begin+lo-invoke, begin+hi-invoke] if offset else None),
                            nativeBracketWidthMs=upper-lower,callbackToReceiptMs=key["echoOutputAt"]-callback,
                            boundary=phase_bounds(sent,lower,upper,callback,offset))
            else:
                assert key["callbackAt"] is None and key["invokeAt"] is None
            return item
        assert len(phase["slowest"]) == 5
        result.append({"name":scenario["name"],"clockIntersectionMs":hi-lo if offset else None,
                       "p99":join(phase["p99Probe"]),"slowest":[join(k) for k in phase["slowest"]]})
    assert len(result) == 5 and len(entered) == sum(s["latencyMs"]["n"] for s in raw["scenarios"])
    return {"traceEnabled":enabled,"matchedNativeKeys":len(entered),"nativeBrackets":len(ui),"cadenceHz":float(cadence[1]),
            "plainMiBs":500/raw["textSeconds"],"parsedBytes":parsed,"terminalExit":terminal_exit,"terminalFailures":archived["failures"],"phases":result}

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("directory",type=Path)
    parser.add_argument("mode",choices=["on","off"])
    args=parser.parse_args()
    report=analyze(args.directory,args.mode=="on")
    (args.directory/"observer.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(f"{args.mode}: {report['matchedNativeKeys']} joined inputs, {report['nativeBrackets']} UI brackets, {report['plainMiBs']:.3f} MiB/s, terminal exit {report['terminalExit']}")
