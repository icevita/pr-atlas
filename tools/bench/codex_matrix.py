"""Run five Codex configurations three times per public case. Resume by running again."""
import json, os, re, subprocess, sys, tempfile
from statistics import median
from pathlib import Path

import bench

CASES = json.loads((bench.HERE / 'cases.json').read_text())
CASES['n8n-47588'] = dict(
    pr=dict(owner='n8n-io', repo='n8n', number=47588),
    title='refactor(engine): Decide the failure of an execution only from the execution row',
    head='88e98b381377a40d17714580799d219c458016ed',
    base='6ec88d8acf1b283ce48bae1e231d482612d197c1', files=17)
SKIP = set()
CONFIGS = [('gpt-6.2-astra','low'), ('gpt-6.2-astra','medium'),
           ('gpt-6.3-astra','low'), ('gpt-6.3-astra','medium'), ('gpt-6.2-sol','medium')]


def refactor_checkout(tmp, host):
    # PR 47588 was squash merged. Test the pinned public commit in a disposable checkout.
    case = CASES['n8n-47588']
    repo = host.CACHE / 'repos/n8n-io__n8n'
    wt = Path(tmp) / 'refactor'
    opts = ['git','-c','core.hooksPath=/dev/null','-c','core.symlinks=false',
            '-c','filter.lfs.process=', '-c','filter.lfs.smudge=', '-c','filter.lfs.required=false']
    subprocess.run(opts + ['clone','--no-checkout','--quiet','--filter=blob:none',
                   '--reference-if-able',str(repo),'https://github.com/n8n-io/n8n.git',str(wt)],check=True)
    subprocess.run(opts + ['-C',str(wt),'checkout','--detach','--quiet',case['head']],check=True)
    return wt


def evidence(case, data, paths):
    sc = bench.score(case, data, paths)
    sc['unclassified'] = sum(len(g['paths']) for g in data['skim'] if g['title']=='Other changes')
    for check in sc['checks']:
        p, = [p for p in paths if p.endswith(check['file'])]
        # Keep claims file-specific. Generic index.tsx or table.tsx text from other ideas is misleading.
        lines = []
        for idea in data['ideas']:
            for row in idea['files'] + idea.get('also', []):
                if row['path']==p:
                    lines.extend([row.get(k,'') for k in ('gist','summary','check')])
                    lines.extend(s.get('note','') for s in row.get('spots',[]))
        lines.extend(r['note'] for r in data['risks'] if r['path']==p)
        text = ' '.join(filter(None,lines))
        check['evidence'] = text
        keywords = next(c['keywords'] for c in case['truth']['important'] if c['file']==check['file'])
        norm = lambda s: re.sub(r'[^a-z0-9]', '', s.lower())
        check['keyword_hit'] = check['where'] in ('close','glance') and any(norm(k) in norm(text) for k in keywords)
        del check['named']
    return sc


def run(name, case, wt, out, live):
    h = bench.load_host(bench.ROOT)
    payload,paths,ms = bench.payload_for(case,bench.ROOT,wt,h)
    if len(paths)!=case['files'] or bench.git(wt,'rev-parse','HEAD').strip()!=case['head']:
        raise RuntimeError('Wrong checkout')
    print(name, len(paths), 'files, local preparation', ms, 'ms')
    samples = {cfg:[] for cfg in CONFIGS}
    for trial in range(3):
        for model,effort in CONFIGS[trial:]+CONFIGS[:trial]:
            key = f'{name}-{model}-{effort}-{trial+1}'
            dest = out / (key+'.json')
            if not dest.exists():
                if not live or (model,effort) in SKIP:
                    continue
                print('Starting',key,flush=True)
                h = bench.load_host(bench.ROOT)
                h.CACHE=out/'scratch'
                h.CACHE.mkdir(exist_ok=True)
                # Never count an automatic fallback as a result for a named model.
                unavailable = h.MODEL_UNAVAILABLE
                h.MODEL_UNAVAILABLE = re.compile(r'(?!)')
                h.PRESETS['codex']['balanced']=(model,effort)
                if h.resolve_preset('codex',{'preset':'balanced'})[1:3]!=(model,effort):
                    raise RuntimeError('Local preset override would invalidate the comparison')
                try:
                    d=bench.run_one(case,h,payload,wt,'codex',model,effort,'balanced')
                except RuntimeError as exc:
                    if not unavailable.search(str(exc)):
                        raise
                    print('Unavailable:',model,effort,flush=True)
                    SKIP.add((model,effort))
                    continue
                meta=d['_meta']
                if meta['head']!=case['head'] or meta['usage']['requested']!=model or not meta['repo']:
                    raise RuntimeError('Unexpected model or checkout')
                d['_audit']=evidence(case,d,paths)
                tmp=dest.with_suffix('.tmp')
                tmp.write_text(json.dumps(d,indent=2))
                tmp.replace(dest)
            d=json.loads(dest.read_text())
            samples[model,effort].append(d['_bench']['seconds'])
            print(key,d['_bench']['seconds'],'seconds',d['_audit']['coverage'],'coverage')
    for cfg,seconds in samples.items():
        if len(seconds)==3:
            print(name,*cfg,'median',median(seconds),'range',min(seconds),max(seconds))


def main():
    os.umask(0o077)
    live='--run' in sys.argv
    base=bench.load_host(bench.ROOT)
    version=bench.git(bench.ROOT,'rev-parse','--short','HEAD').strip()
    out=base.CACHE / 'benchmarks' / ('codex-matrix-'+version)
    if live:
        out.mkdir(parents=True,exist_ok=True)
        print('Saving in',out)
    for name,case in CASES.items():
        with tempfile.TemporaryDirectory() as tmp:
            if name=='n8n-47588':
                if not live or all((out / f'{name}-{model}-{effort}-{t}.json').exists() for model,effort in CONFIGS for t in (1,2,3)):
                    continue
                wt=refactor_checkout(tmp,base)
            else:
                wt=bench.checkout(case,base)
            run(name,case,wt,out,live)


if __name__=='__main__':
    main()
