"""Retrospective, constrained policy search. No model/API calls. Python 3.9+."""
from __future__ import annotations
from pathlib import Path
import json, re, os, hashlib
from dataclasses import dataclass, replace
from statistics import mean
import experiment as e
import analyze as audit
from decision import Policy

BASE = Path(__file__).resolve().parent
FAMILIES = {
    'score': ('p50','p75','p90'),
    'anchor': ('a1','a0','a1version'),
    'both': ('a1p50','a1p75','a1p90'),
}
CYCLE = [v[i] for i in range(3) for v in FAMILIES.values()]
BUDGET = 4
def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=True)+'\n'

def features(text, tables):
    """Available before calling a model. No case ID, gold, expected evidence, group or outcome."""
    hits = {name for t in tables for _, name in e.matches(text,t.rows)}
    terms = {e.normalized(x) for t in tables for row in t.rows for x in [row[0],*row[2]]}
    norm = e.normalized(text)
    variants = re.findall(r'[a-z][a-z0-9.]+-\d+(?:\.\d+)?[mb](?![a-z0-9])',norm)
    return dict(
        anchors=len(hits),
        unknown_version=int(any(t not in terms for t in variants)),
        han=len(re.findall(r'[\u4e00-\u9fff]',text)),
        words=len(re.findall(r'[A-Za-z0-9]+',text)),
        digits=len(re.findall(r'[0-9]',text)),
        threshold=int('至少' in text),
        column_hits=max(len(e.matches(text,t.columns,column=True)) for t in tables),
        has_comparator=int('比' in text),
    )

@dataclass(frozen=True)
class Row:
    rule: dict
    qwen: dict
    x: dict
    score: float = 0.
    @property
    def key(self): return self.rule['id']
    @property
    def paper(self): return self.rule['paper']
    @property
    def eligible(self): return self.rule['selection'] is None

def fit(rows):
    # Estimate whether fallback adds a correct, grounded answer. Not the v3 task or original weights.
    return Policy.fit([(r.x, audit.joint_hit(r.qwen) and not audit.joint_hit(r.rule)) for r in rows if r.eligible])

def score_rows(train, held):
    assert {r.paper for r in train}.isdisjoint(r.paper for r in held)
    trained = fit(train)
    return [replace(r,score=trained.probability(r.x)) for r in held]

def call(name, unlinked, x, score):
    if name=='always_qwen': return True
    if not unlinked or name=='rules': return False
    if name=='fallback': return True
    if name not in CYCLE: raise ValueError(name)
    if name.startswith('a') and x['anchors']>int(name[1]): return False
    if name.endswith('version') and x['unknown_version']: return False
    return 'p' not in name or score>=int(name.split('p')[1])/100

def response(name,r):
    if name=='always_qwen': return dict(r.qwen,model_called=True)
    use=call(name,r.eligible,r.x,r.score)
    chosen=r.qwen if use else r.rule
    return dict(chosen,model_called=use,seconds=r.rule['seconds']+(r.qwen['seconds'] if use else 0))

def replay(name,rows):
    return {r.key:response(name,r) for r in rows}

def wrong_support(v):
    return v['result']['label']==e.SUPPORT and v['gold']!=e.SUPPORT

def delta(parent, child):
    assert parent.keys()==child.keys()
    changes=lambda test: sorted(k for k in parent if not test(parent[k]) and test(child[k]))
    return {'fixed':changes(audit.joint_hit),'broken':changes(lambda x:not audit.joint_hit(x)),
            'new_false_support':changes(wrong_support)}

def summary(result):
    rows=list(result.values())
    m=e.metrics(rows)
    m.update(calls=sum(r['model_called'] for r in rows),
             answered=sum(r['result']['label']!=e.INSUFFICIENT for r in rows),
             false_ids=sorted(r['id'] for r in rows if wrong_support(r)),
             joint_miss_ids=sorted(r['id'] for r in rows if not audit.joint_hit(r)))
    return m

def search(rows, mode):
    """All proposals are compared with the immutable rules parent on inner out-of-fold records.
    The adaptive order changes the fourth proposal, never the acceptance test."""
    parent=replay('rules',rows)
    memory={k:[] for k in FAMILIES}
    trace=[]
    best='rules'
    rank=(0,0)
    pending=CYCLE.copy()
    for i in range(len(CYCLE) if mode=='grid' else BUDGET):
        if mode=='adaptive' and i>=len(memory):
            available=[f for f,vals in FAMILIES.items() if set(pending).intersection(vals)]
            f=max(available,key=lambda k:mean(memory[k]))
            patch=next(v for v in FAMILIES[f] if v in pending)
        else:
            patch=pending[0]
            f=next(f for f,v in FAMILIES.items() if patch in v)
        pending.remove(patch)
        candidate=replay(patch,rows)
        diff=delta(parent,candidate)
        fixed,lost,fp=(len(diff[x]) for x in ['fixed','broken','new_false_support'])
        calls=sum(v['model_called'] for v in candidate.values())
        utility=fixed-lost-3*fp
        memory[f].append(utility)
        eligible=fixed>0 and not lost and not fp
        if eligible and (fixed,-calls)>rank:
            best,rank=patch,(fixed,-calls)
        trace.append(dict(proposal=patch, family=f, eligible=eligible, utility=utility,
                          calls=calls,leader=best,**diff))
    return best,trace

def oracle(arms,stage):
    keys=[k for k,r in arms['rules'].items() if k[1]==stage and r['split']=='test']
    hits={a:{k[0] for k in keys if audit.joint_hit(rows[k])} for a,rows in arms.items()}
    rq=hits['rules']|hits['qwen9b']
    all3=rq|hits['cascade8b']
    return dict(n=len(keys),rules_qwen=len(rq),all_three=len(all3),
                cascade_only=sorted(all3-rq),qwen_rescues=sorted(hits['qwen9b']-hits['rules']),
                qwen_breaks=sorted(hits['rules']-hits['qwen9b']),
                none_correct=sorted({k[0] for k in keys}-all3))

def run():
    cases,tables=e.cases_from_file(),e.read_tables()
    arms=audit.verified_runs(cases,tables)
    data=[]
    for c in cases:
        k=(c.id,'multi')
        rule=arms['rules'][k]
        data.append(Row(rule,arms['qwen9b'][k],features(c.claim,[tables[t] for t in rule['candidates']])))
    result={'oracle':{stage:oracle(arms,stage) for stage in audit.STAGES},'folds':{}}
    strategies=['rules','always_qwen','fallback','a1','a0','p50','fixed','adaptive','grid']
    predictions={k:{} for k in strategies}
    records=[]
    for paper in sorted({r.paper for r in data if r.rule['split']=='test'}):
        train=[r for r in data if r.paper!=paper]
        test=[r for r in data if r.paper==paper]
        dev=[]
        for inner in sorted({r.paper for r in train}):
            dev+=score_rows([r for r in train if r.paper!=inner],[r for r in train if r.paper==inner])
        assert len({r.key for r in dev})==len(train)==52 and len(test)==20
        searches={m:search(dev,m) for m in ('fixed','adaptive','grid')}
        # Freeze patch choice BEFORE final scoring on this fold.
        held=score_rows(train,test)
        policies={n:searches[n][0] if n in searches else n for n in strategies}
        fold=dict(train_papers=sorted({r.paper for r in train}),n_train_unlinked=sum(r.eligible for r in train),
                  search=searches,model=fit(train).to_dict(),performance={})
        for name,patch in policies.items():
            out=replay(patch,held)
            predictions[name].update(out)
            fold['performance'][name]=summary(out)
        result['folds'][paper]=fold
        for r in held:
            rec=dict(id=r.key,paper=paper,score=r.score,features=r.x,truth=r.rule['gold'],
                     expected=r.rule['expected'],unlinked=r.eligible,decisions={})
            for n,p in policies.items():
                v=predictions[n][r.key]
                rec['decisions'][n]=dict(patch=p,called=v['model_called'],joint=audit.joint_hit(v),
                                         label=v['result']['label'],evidence=v['result']['evidence'])
            records.append(rec)
    result['metrics']={k:{**summary(v),**delta(predictions['rules'],v)} for k,v in predictions.items()}
    result['adaptive_vs_fixed']=delta(predictions['fixed'],predictions['adaptive'])
    result['inputs']={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in
                      sorted([*Path('runs').glob('*.jsonl'),*Path('data').glob('*.*'),*Path('.').glob('*.py')])}
    return result,records

if __name__=='__main__':
    os.chdir(BASE)
    results,rows=run()
    Path('outcomes.json').write_text(dump(results),encoding='utf-8')
    Path('predictions.jsonl').write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in rows),encoding='utf-8')
    print('Historical multi-table replay. Times are estimates from historical calls.')
    for strategy,m in results['metrics'].items():
        print(f"{strategy:12} joint {m['joint']}/60  verdict {m['verdict']}/60  evidence {m['evidence']}/47  false {m['false_support']}/33  calls {m['calls']}  answered {m['answered']}  est {m['mean_s']:.4f}s")
    print(results['oracle'])
    for p,x in results['folds'].items():
        print(p, {m:(best,[q['proposal'] for q in log]) for m,(best,log) in x['search'].items()})

