# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Join each retained key to the original WK evaluation and to foreground JS spans."""
import contextlib
import io
import json
import math
import re
import shutil
import sys
import tempfile
from pathlib import Path

import bench_summary

NUMBER = r"([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][-+]?\d+)?)"

def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def intervals(spans, left, right):
    """Nested channel callbacks and synchronous parses count once in the union."""
    ordered = sorted((max(a,left), min(b,right)) for a,b in spans if b>left and a<right and b>a)
    total = 0.
    previous = left
    for a,b in ordered:
        total += max(0., b-max(a,previous))
        previous = max(previous,b)
    return total

def coverage(spans, left, right):
    by={}
    all_spans=[]
    for kind in ("parse","render","delivery"):
        per=[]
        for pane in range(4):
            calls=[(s[2],s[3]) for s in spans if s[0]==kind and s[1]==pane]
            per.append(round(intervals(calls,left,right),3))
            all_spans.extend(calls)
        by[kind+"ByPaneMs"]=per
    observed=intervals(all_spans,left,right)
    by["observedUnionMs"]=round(observed,3)
    by["unobservedMs"]=round(max(0,right-left-observed),3)
    return by

def grade(folder,mode):
    raw=load(folder/"report.json")
    assert raw["renderersAtStart"]==raw["renderersAtEnd"]==["webgl"]*4
    assert raw["spinnerMode"]=="animated" and raw["reducedMotionRequested"] is True and raw["textSeconds"]>0
    display=(folder/"display-power.txt").read_text()
    hz=re.search(r"Native display-link cadence: ([\d.]+) Hz",display)
    assert display.splitlines()[0]=="arm64" and hz and 59.5<=float(hz[1])<=60.5
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp)
        for name in ("launched_ms","samples.csv","report.json"):shutil.copyfile(folder/name,tmp/name)
        with contextlib.redirect_stdout(io.StringIO()):
            exitcode=bench_summary.main(tmp,system="Darwin",require_animated_spinner=True)
        assert load(tmp/"summary.json")==load(folder/"summary.json")
        assert exitcode==int((folder/"terminal.exit").read_text())
    log=re.sub(r"\x1b\[[0-9;]*m","",(folder/"app.log").read_text())
    note=(folder/"report.json.log").read_text().splitlines()
    phases=[json.loads(l.split(" timing: ",1)[1]) for l in note if " timing: " in l]
    rounds=[json.loads(l.split(" done: ",1)[1]) for l in note if "yes round " in l and " done: " in l]
    assert len(phases)==5 and len(rounds)==3 and len(raw["scenarios"])==7
    assert all(len(s["parsedBytes"])==3 and min(s["parsedBytes"])>0 for s in rounds)
    def events(prefix,pattern,join):
        rows=re.findall(re.escape(prefix)+" "+pattern,log)
        pairs=[join(row) for row in rows]
        result=dict(pairs)
        assert len(result)==len(pairs),prefix
        return result
    chan=r"channel=(\d+) index=(\d+) "
    native=r"native_ms="+NUMBER+r"(?=\s|$)"
    cal=events("bench echo calibration",r"channel=(\d+) sequence=(\d+) "+native,lambda r:(int(r[1]),(int(r[0]),float(r[2]))))
    dispatch=events("bench echo dispatch",chan+native,lambda r:((int(r[0]),int(r[1])),float(r[2])))
    wk=events("bench quiet WK evaluate",chan+"before_ms="+NUMBER+" after_ms="+NUMBER+r"(?=\s|$)",lambda r:((int(r[0]),int(r[1])),[float(r[2]),float(r[3])]))
    entries=events("bench quiet input entered",r"sequence=(\d+) index=(\d+) "+native,lambda r:((int(r[0]),int(r[1])),float(r[2])))
    reads=events("bench quiet PTY echo read",r"sequence=(\d+) index=(\d+) "+native,lambda r:((int(r[0]),int(r[1])),float(r[2])))
    assert len(cal)==10 and entries.keys()==reads.keys()
    reports=events("bench pane ownership",r"sequence=(\d+) records=(\[[^\n\r]+)",lambda r:(int(r[0]),json.loads(r[1])))
    enabled=mode=="on"
    assert bool(wk)==enabled and bool(reports)==enabled
    result=[]
    for scenario,phase in zip(raw["scenarios"][2:],phases,strict=True):
        start,end=phase["clockStart"],phase["clockEnd"]
        seq=start["sequence"]
        channel,a=cal[seq]
        ch,z=cal[end["sequence"]]
        assert channel==ch==start["channel"]==end["channel"]
        lo=max(start["before"]-a,end["before"]-z);hi=min(start["after"]-a,end["after"]-z)
        observed={x["index"]:x for x in reports.get(seq,[])}
        retained={q["index"]:q for q in [*phase["slowest"],phase["p99Probe"]]}
        assert (set(retained)==set(observed)) if enabled else not observed
        keys=[]
        for index,q in retained.items():
            if not q["rendered"] or q["ambiguous"] or q["echoMessageIndex"] is None:
                keys.append({"index":index,"latencyMs":q["latencyMs"],"matched":False});continue
            msg=(channel,q["echoMessageIndex"]);key=(seq,index)
            assert msg in dispatch and key in entries and entries[key]<=reads[key]<=dispatch[msg]
            t=q["inputAt"];recv=q["echoOutputAt"]-t;parsed=q["echoParsedAt"]-t;finish=q["finishedAt"]-t
            assert math.isclose(finish,q["latencyMs"],abs_tol=1.1)
            item={"index":index,"p99":index==phase["p99Probe"]["index"],"matched":True,"latencyMs":q["latencyMs"],
                  "inputToNativeMs":[entries[key]+lo-t,entries[key]+hi-t] if lo<=hi else None,
                  "ptyReadToDispatchMs":dispatch[msg]-reads[key],"receiptMs":recv,"parseMs":parsed,"finishMs":finish}
            if enabled:
                w=observed[index];ss=w["spans"];assert len(w["queued"])==4 and all(len(s)>=4 and s[2]<=s[3] for s in ss)
                assert all(s[0] in {"parse","render","delivery","frame","invoke"} and s[1] in range(-1,4) for s in ss)
                item.update(droppedSpans=w["dropped"],queuedAtInputMs=w["queued"])
                if msg in wk:
                    before,after=wk[msg];assert dispatch[msg]<=before<=after
                    item.update(dispatchToWKCallMs=before-dispatch[msg],wkCallMs=after-before)
                    callback=[s for s in ss if s[0]=="delivery" and s[1]==3 and s[4]==msg[1]]
                    assert len(callback)<=1
                    if callback:
                        cb=callback[0][2];item["quietOrderedDeliveryMs"]=recv-cb
                        item["wkCallToCallbackMs"]=[t+cb-before-hi,t+cb-before-lo] if lo<=hi else None
                        if lo<=hi and not w["dropped"]:
                            # The intersection is inside this interval for every calibrated clock offset.
                            item["wkToCallbackCertainInterval"]=coverage(ss,max(0,before+hi-t),cb) if before+hi-t<=cb else None
                if not w["dropped"]:
                    item["inputToReceiptWork"]=coverage(ss,0,recv)
                    item["parseToRenderWork"]=coverage(ss,parsed,finish)
                item["quietRenderRequests"]=[{"requestedMs":s[4],"startedMs":s[2],"returnedMs":s[3]} for s in ss if s[0]=="render" and s[1]==3]
                item["frameCallbacks"]=[s[2:5] for s in ss if s[0]=="frame"]
                item["jsInvokeMs"]=[s[2] for s in ss if s[0]=="invoke"]
            keys.append(item)
        assert any(k["matched"] for k in keys)
        result.append({"name":scenario["name"],"p99":scenario["latencyMs"]["p99"],"keys":keys})
    joined=[k for s in result for k in s["keys"] if k.get("dispatchToWKCallMs") is not None and k.get("quietOrderedDeliveryMs") is not None]
    if enabled:
        assert len(joined)>=5 and any(k.get("quietRenderRequests") for k in joined)
        assert any(k.get("inputToReceiptWork") and sum(k["inputToReceiptWork"]["parseByPaneMs"])>0 for k in joined)
    return {"mode":mode,"terminalExit":exitcode,"throughputMiBs":500/raw["textSeconds"],"cadenceHz":float(hz[1]),
            "perPaneParsed":[s["parsedBytes"] for s in rounds],"joinedKeys":len(joined),"phases":result}

if __name__=="__main__":
    folder=Path(sys.argv[1]);assert sys.argv[2] in ("on","off")
    result=grade(folder,sys.argv[2]);(folder/"ownership.json").write_text(json.dumps(result,indent=2)+"\n")
    print(result["mode"],"joined keys",result["joinedKeys"],"MiB/s",round(result["throughputMiBs"],3),"p99",[round(x["p99"]) for x in result["phases"]])
