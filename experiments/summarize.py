"""Collapse disjoint study conditions without treating replays as new calls."""
from pathlib import Path
import csv, json, statistics, hashlib
from collections import Counter

root = Path(__file__).resolve().parent
def obj(name):
    return json.loads((root/name).read_text(encoding="utf8"))
def lines(name):
    return list(map(json.loads,(root/name).read_text(encoding="utf8").splitlines()))
def save(name, rows):
    with (root/name).open("w",encoding="utf8", newline="") as f:
        w=csv.DictWriter(f,list(rows[0]),lineterminator="\n")
        w.writeheader()
        w.writerows(rows)

rows=[]
def tabulate(study,arm,records,timing):
    n=len(records)
    verdict=evidence=joint=false=ne=nf=0
    for r in records:
        v=r["prediction"]==r["gold"]
        g=r["gold"]!="证据不足"
        ok=g and bool(r["evidence_correct"])
        ne+=g
        nf+=r["gold"]!="支持"
        verdict+=v
        evidence+=ok
        joint+=v and (ok or not g)
        false+=r["gold"]!="支持" and r["prediction"]=="支持"
    rows.append(dict(study=study,method=arm,n=n,verdict=verdict,joint=joint,evidence=evidence,evidence_n=ne,
                     false_support=false,non_support_n=nf,mean_s=round(statistics.mean(x["seconds"] for x in records),7),timing=timing))

for study in ("rewrite_mac","alias_qwen9b","decision"):
    data=lines("decision/artifacts/results.jsonl" if study=="decision" else "early/"+study+".jsonl")
    for arm in dict.fromkeys(x["arm"] for x in data):
        tabulate(study,arm,[x for x in data if x["arm"]==arm],"archived_shared_cost")

for stage in ("given","multi"):
    for arm in ("rules","qwen9b","cascade8b"):
        data=lines("linking/runs/"+arm+".jsonl")
        part=[dict(x,prediction=x["result"]["label"],evidence_correct=x["result"]["evidence"]==x["expected"])
             for x in data if x["split"]=="test" and x["stage"]==stage]
        assert len(part)==len(set(x["id"] for x in part))==60
        tabulate(stage,arm,part,"archived_measured")
for arm,m in obj("linking/outcomes.json")["metrics"].items():
    if arm in ("rules","always_qwen"):continue
    rows.append(dict(study="multi",method=arm,n=60,verdict=m["verdict"],joint=m["joint"],evidence=m["evidence"],
        evidence_n=m["evidence_n"],false_support=m["false_support"],non_support_n=m["non_support_n"],
        mean_s=round(m["mean_s"],7),timing="estimated_replay"))
save("scores.csv",rows)
summary=[]
for r in obj("pdf/audit.json"):
    paper,version=obj("pdf/sources.json")[r["file"]]
    assert r["pages"]==r["scanned"]
    assert len(r["targets"])==12
    summary.append(dict(paper=paper,url="https://arxiv.org/pdf/"+version,sha256=r["sha256"],pages=r["pages"],
        direct=len(r["direct"]),raw=r["raw"],mineru=len(r["mineru"]),
        located=sum(any(c["header"] and c["anchors"]>=2 for c in t["columns"]) for t in r["mineru"]),
        n=len(r["targets"]),**{k+"_hit":sum(t[k]=="hit" for t in r["targets"]) for k in ("direct","mineru")}))
save("pdf/coverage.csv",summary)
print(len(rows),"conditions")
print({k:sum(r[k] for r in summary) for k in list(summary[0])[3:]})
