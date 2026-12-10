# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
from pathlib import Path
import json,os,subprocess,sys,time
runner=Path(os.environ['RUNNER_TEMP'])
receipt=runner/'receipts'
env=dict(os.environ)
clock=time.monotonic
def stage(name,side,args):
    cwd=runner/side
    env['CARGO_TARGET_DIR']=str(runner/(side+'-target'))
    start=clock()
    print(name,side,' '.join(args),flush=True)
    with (receipt/(name+'.log')).open('w') as out:
        result=subprocess.run(args,cwd=cwd,env=env,stdout=out,stderr=subprocess.STDOUT)
    tree=subprocess.check_output(['git','rev-parse','HEAD^{tree}'],cwd=cwd,text=True).strip()
    item=dict(stage=name,code=result.returncode,seconds=round(clock()-start,2),src=side+'-'+tree,runner=os.getenv('RUNNER_OS'),target=side+'-target')
    with (receipt/'remote-results.jsonl').open('a') as f: print(json.dumps(item),file=f)
    print(json.dumps(item),flush=True)
    if result.returncode and not name.startswith('strict'):
        print((receipt/(name+'.log')).read_text()[-2000:],flush=True)
    return result.returncode
checks=[('fmt','candidate',['cargo','fmt','--all','--','--check']),('app','candidate',['cargo','test','--locked','-p','tauminus-app','--lib','session::','--','--test-threads=1']),('watch','candidate',['cargo','test','--locked','-p','tauminus-runtime','--lib','watch::','--','--test-threads=1']),('deps','candidate',['cargo','xtask','deps'])]
for side,suffix in [('candidate',''),('control','-control')]:
    lint=['cargo','clippy','--locked','-p','tauminus-app','-p','tauminus-runtime','--all-targets']
    checks.extend([('strict'+suffix,side,lint+['--','-D','warnings']),('lint'+suffix,side,lint+['--keep-going','--message-format=json','--','-W','clippy::all'])])
errors=[]
for name,side,args in checks:
    code=stage(name,side,args)
    if code!=(101 if name.startswith('strict') else 0):errors.append((name,code))
if errors: raise SystemExit(str(errors))

from collections import Counter
import os
from pathlib import Path
import json,re,sys
ev=Path(os.environ["RUNNER_TEMP"])/"receipts"
def strict(name):
    lines=(ev/(name+'.log')).read_text(encoding='utf-8').splitlines()
    return [(line,next(s.strip() for s in lines[i+1:i+7] if '-->' in s)) for i,line in enumerate(lines) if line.startswith('error: ') and not line.startswith('error: could not compile')]
def lint(name):
    out=Counter()
    for row in (ev/(name+'.log')).read_text().splitlines():
        if not row.startswith('{'):continue
        j=json.loads(row)
        if j.get('reason')!='compiler-message':continue
        m=j['message'];spans=[s for s in m['spans'] if s['is_primary']]
        if not spans or m['level'] not in ('warning','error'):continue
        s=spans[0]
        key=[j['target']['name'],j['target']['kind'],j['target'].get('test'),(m['code'] or {}).get('code'),m['message'],s['file_name'],[r['text'].strip() for r in s['text']]]
        out[json.dumps(key)]+=1
    return out
a,b=lint('lint-control'),lint('lint')
s,t=strict('strict-control'),strict('strict')
r={'strictControl':s,'strictCandidate':t,'baseCount':sum(a.values()),'candidateCount':sum(b.values()),'introduced':list((b-a).elements()),'removed':list((a-b).elements())}
(ev/'clippy-delta.json').write_text(json.dumps(r,indent=2))
print('strict',len(s),len(t),'match',s==t,'all targets',sum(a.values()),sum(b.values()),'new',len(r['introduced']),'removed',len(r['removed']))
for new in r['introduced']: print(new)
raise SystemExit(bool(r['introduced']) or s!=t)
