# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

from pathlib import Path
import csv, importlib.util, json, math, re, shutil, sys, tempfile
from collections import defaultdict

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

def verify(folder, role, source):
    raw=read(folder/"report.json")
    assert raw["inputTransport"]==role and raw["grid"]=={"cols":35,"rows":13}
    assert raw["renderersAtStart"]==raw["renderersAtEnd"]==["webgl"]*4
    assert raw["spinnerMode"]=="animated" and raw["reducedMotionRequested"] is True
    assert raw["textSeconds"]>0 and len(raw["scenarios"])==7 and all(s["completed"] for s in raw["scenarios"])
    official=read(folder/"summary.json")
    sys.path.insert(0,str(source.resolve()))
    spec=importlib.util.spec_from_file_location("priority_original_grader",source/"bench_summary.py")
    grader=importlib.util.module_from_spec(spec);spec.loader.exec_module(grader)
    with tempfile.TemporaryDirectory() as tmp:
        dest=Path(tmp)
        for f in ("report.json","samples.csv","launched_ms"):
            shutil.copyfile(folder/f,dest/f)
        code=grader.main(dest,system="Darwin",require_animated_spinner=True)
        assert code==int((folder/"terminal.exit").read_text()) and read(dest/"summary.json")==official
    assert [s["name"] for s in raw["scenarios"]]==grader.SCENARIOS
    sums=defaultdict(int)
    for row in csv.reader((folder/"webkit-processes.tsv").read_text().splitlines(),delimiter="\t"):
        ms,pid,kib,comm=row
        assert comm and int(pid)>0 and int(kib)>=0
        sums[int(ms)]+=int(kib)
    samples=[(int(t),int(a),int(w)) for t,a,w in csv.reader((folder/"samples.csv").read_text().splitlines())]
    assert len(samples)>100 and all(w==sums[t] for t,_,w in samples)
    display=(folder/"display-power.txt").read_text()
    cadence=re.search(r"Native display-link cadence: ([\d.]+) Hz \((\d+) intervals in ([\d.]+) s\)",display)
    assert display.splitlines()[0]=="arm64" and cadence and 59.5<=float(cadence[1])<=60.5 and int(cadence[2])==120
    log=re.sub(r"\x1b\[[0-9;]*m","",(folder/"app.log").read_text())
    num=r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][-+]?\d+)?"
    def keyed(pattern, arity=2):
        rows=re.findall(pattern,log)
        mapped={tuple(int(x) for x in rec[:arity]):tuple(float(x) for x in rec[arity:]) for rec in rows}
        assert len(mapped)==len(rows)
        return mapped
    scheme=keyed(r"bench quiet scheme entry sequence=(\d+) index=(\d+) callback=(\d+) scheme_ms=("+num+r")")
    commands=keyed(r"bench quiet input entered sequence=(\d+) index=(\d+) native_ms=("+num+r")")
    writes=keyed(r"bench quiet PTY write returned sequence=(\d+) index=(\d+) native_ms=("+num+r")")
    reads=keyed(r"bench quiet PTY echo read sequence=(\d+) index=(\d+) native_ms=("+num+r")")
    dispatch=keyed(r"bench echo dispatch channel=(\d+) index=(\d+) native_ms=("+num+r")")
    evaluate=keyed(r"bench quiet WK evaluate channel=(\d+) index=(\d+) before_ms=("+num+r") after_ms=("+num+r")")
    assert scheme.keys()==commands.keys()==writes.keys()==reads.keys()
    chunks=(folder/"report.json.log").read_text().splitlines()
    phases=[json.loads(line.split(" timing: ",1)[1]) for line in chunks if " timing: " in line]
    rounds=[json.loads(line.split(" done: ",1)[1]) for line in chunks if "yes round " in line and " done: " in line]
    assert len(rounds)==3 and all(len(r["parsedBytes"])==3 and min(r["parsedBytes"])>0 for r in rounds)
    assert len(phases)==5 and sum(s["latencyMs"]["n"] for s in raw["scenarios"][2:])==len(commands)
    for phase,s in zip(phases,raw["scenarios"][2:],strict=True):
        seq=phase["clockStart"]["sequence"];ch=phase["clockStart"]["channel"]
        assert len(phase["slowest"])==5
        for key in [*phase["slowest"],phase["p99Probe"]]:
            f=key["fetchMark"];k=seq,key["index"];cb,t0=scheme[k]
            assert cb==f["callback"] and key["inputAt"] <= f["at"] <= key["finishedAt"]
            assert f["priority"]==("high" if role=="candidate" else "auto")
            assert t0<=commands[k][0]<=reads[k][0]
            if key["rendered"]:
                out=ch,key["echoMessageIndex"]
                assert reads[k][0]<=dispatch[out][0]<=evaluate[out][0]<=evaluate[out][1]
        assert math.isclose(phase["p99Probe"]["latencyMs"],s["latencyMs"]["p99"],abs_tol=1e-7)
    print(role,"MiB/s",500/raw["textSeconds"],"joined native writes",len(commands),"original failures",official["failures"])
    return code

if __name__=="__main__":
    a,b=Path("bench-control"),Path("bench-candidate")
    assert (a/"binary.sha256").read_bytes()==(b/"binary.sha256").read_bytes()
    assert (a/"transport-sources.txt").read_bytes()==(b/"transport-sources.txt").read_bytes()
    results=[verify(f,role,Path("ci")) for f,role in ((a,"control"),(b,"candidate"))]
    raise SystemExit(int(any(results)))
