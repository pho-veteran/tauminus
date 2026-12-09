import collections
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
from time import monotonic

spec = importlib.util.spec_from_file_location("bench", "ci/bench_session_load.py")
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)
idle_window = bench.idle_window
output = Path(sys.argv[2])
phase = iter(("one-tab", "loaded"))

def maps(pid):
    groups = collections.defaultdict(lambda: collections.Counter())
    region = None
    for line in Path(f"/proc/{pid}/smaps").read_text().splitlines():
        if re.match(r"^[a-f0-9]+-[a-f0-9]+ ", line):
            fields = line.split(maxsplit=5)
            region = fields[5] if len(fields) == 6 else "[anonymous]"
        elif region is not None and line.startswith(("Rss:", "Pss:", "Private_Clean:", "Private_Dirty:", "Anonymous:", "Referenced:")):
            field, value, unit = line.split()
            groups[region][field.strip(":")] += int(value)
    return dict(sorted(groups.items(), key=lambda kv: -kv[1]["Rss"]))

def threads(pid):
    results = {}
    for stat in Path(f"/proc/{pid}/task").glob("*/stat"):
        try:
            name, data = stat.read_text().rsplit(")",1)
            fields = data.split()
            results[str((stat.parent.name, fields[19]))] = [name.split("(",1)[1], int(fields[11])+int(fields[12])]
        except (FileNotFoundError, ProcessLookupError):
            pass
    return results

def measured(pid):
    name=next(phase)
    before={}
    processes=bench.process_sample(pid)
    all_pids=[(pid,desc[2]) for group in processes for (pid, _),desc in group.items()]
    for process,comm in all_pids:
        if process == pid:
            (output/f"{name}-backend-maps.json").write_text(json.dumps(maps(process),indent=2))
        before[process]=threads(process)
    started=monotonic()
    result=idle_window(pid)
    profile={}
    for process,comm in all_pids:
        end=threads(process)
        ticks=collections.Counter()
        for tid,(thread,value) in end.items():
            if tid in before[process]:
                ticks[thread]+=value-before[process][tid][1]
        profile[str(process)]={"process":comm,"ticks_by_thread":ticks.most_common(32)}
    (output/f"{name}-threads.json").write_text(json.dumps({"seconds":monotonic()-started,"hz":os.sysconf("SC_CLK_TCK"),"processes":profile},indent=2))
    return result

bench.idle_window=measured
raise SystemExit(bench.main())

