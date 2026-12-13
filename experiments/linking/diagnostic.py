"""Post-hoc probe after seeing D06. No claim of independent generalization."""
from pathlib import Path
import os, re, json
import experiment as e
import analyze as audit
from replay import run, BASE, summary, delta, dump

def opposite_role(claim, pick, tables):
    """Block A 比 B pairs only when one side uniquely spells the other row's stem."""
    if not pick or claim.count('比')!=1 or '相比' in claim or '相较' in claim:
        return []
    table,a,b,_=pick
    left,right=claim.split('比')
    left=re.split('[，,]',left)[-1]
    right=re.split('[，,]',right)[0]
    index={}
    for name,_,aliases,_ in tables[table].rows:
        for expr in (name,*aliases):
            for stem in re.findall('[a-zA-Z]{4,}',expr.lower()):
                index.setdefault(stem,set()).add(name)
    signals=[]
    for side,text,wrong in [('target',left,b),('reference',right,a)]:
        anchors={s for s in re.findall('[a-zA-Z]{4,}',text.lower()) if len(index.get(s,()))==1}
        ids=set().union(*(index[t] for t in anchors))
        if ids=={wrong}:
            signals.append(dict(side=side,opposite=wrong,stems=sorted(anchors)))
    return signals

def main():
    os.chdir(BASE)
    _,rows=run()
    tables=e.read_tables()
    cases={c.id:c for c in e.cases_from_file()}
    arms=audit.verified_runs(list(cases.values()),tables)
    parent,child,blocked={},{},{}
    for r in rows:
        k=r['id']
        q=r['decisions']['p50']['called']
        rule=arms['rules'][k,'multi']
        arm=arms['qwen9b'][k,'multi'] if q else rule
        parent[k]=child[k]=dict(arm,model_called=q,seconds=rule['seconds']+(arm['seconds'] if q else 0))
        signals=opposite_role(cases[k].claim,arm['result']['evidence'],tables) if q else []
        if signals:
            blocked[k]=signals
            child[k]=dict(parent[k], result=dict(label=e.INSUFFICIENT,reason='review_role',evidence=None))
    out=dict(post_hoc=True,blocked=blocked,summary=summary(child),diff=delta(parent,child))
    Path('posthoc.json').write_text(dump(out),encoding='utf-8')
    print(dump(out))
if __name__=='__main__': main()
