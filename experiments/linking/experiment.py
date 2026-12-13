"""Paired linking and table-selection experiment on curated paper tables."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
from random import Random
import re
from statistics import mean, median
from time import perf_counter
import unicodedata


SEED = 20261212
INSUFFICIENT = "证据不足"
SUPPORT = "支持"
REFUTE = "不支持"
TABLE_SPLIT = {"deberta":"test", "jina_colbert":"test", "bge_m3":"test", "me5_dev":"dev"}
SYSTEM = (
    "你是论文证据链接器。根据主张，从给定表选择同一张表内的目标方法、对照方法和指标列。"
    "t 是表编号，a 是主张描述的目标行编号，b 是基准行编号，c 是列编号。"
    "以 B 为参照或分母，A 更高时，a 是 A，b 是 B。"
    "注意模型版本、数据集、语言、F1 与 EM；行列编号按各自表中的列表。"
    "同一个表必须同时回答两个实体和指标，缺信息或目标行不存在则四个字段都填 0。"
    "只输出 JSON，例如 {\"t\":1,\"a\":2,\"b\":3,\"c\":1}。"
)


@dataclass(frozen=True)
class Case:
    id: str
    group: str
    table: str
    target: str
    baseline: str
    column: str
    direction: str
    unit: str
    limit: str
    claim: str

    @property
    def split(self):
        return "dev" if self.id.startswith("E") else "test"

    @property
    def spec(self):
        return self.direction, self.unit, None if self.limit == "-" else Decimal(self.limit)

    @property
    def evidence(self):
        return self.table, self.target, self.baseline, self.column


@dataclass
class Table:
    id: str
    paper: str
    table: int
    source: str
    context: str
    hints: list
    columns: list
    rows: list

    def values(self, target, baseline, column):
        columns = {c[0]:i for i,c in enumerate(self.columns)}
        rows = {r[0]:r[3] for r in self.rows}
        if column not in columns or target not in rows or baseline not in rows:
            return None
        k = columns[column]
        a,b = rows[target][k],rows[baseline][k]
        return (Decimal(str(a)), Decimal(str(b))) if a is not None and b is not None else None


def cases_from_file():
    with Path("data/claims.txt").open(encoding="utf-8") as source:
        return [Case(*line.strip().split("|",9)) for line in source
                if line.strip() and not line.startswith("#")]


def read_tables():
    tables = {}
    for row in json.loads(Path("data/tables.json").read_text(encoding="utf-8")):
        table = Table(**row)
        assert table.id not in tables
        assert len({c[0] for c in table.columns}) == len(table.columns)
        assert len({r[0] for r in table.rows}) == len(table.rows)
        assert all(len(r[3]) == len(table.columns) for r in table.rows)
        tables[table.id] = table
    return tables


def normalized(text):
    return unicodedata.normalize("NFKC",text).casefold()


def matches(claim, options, column=False):
    text = normalized(claim)
    spans = set()
    for option in options:
        key, _, aliases = option[:3]
        terms = aliases if column else [key,*aliases]
        for term in terms:
            p = normalized(term)
            if not p:
                continue
            left = r"(?<![a-z0-9+_-])" if p[0].isascii() else ""
            right = r"(?![a-z0-9+_-])" if p[-1].isascii() else ""
            pattern = left + re.escape(p) + right
            spans.update((m.start(),m.end(),key) for m in re.finditer(pattern,text))
    selected = []
    for left,right,key in sorted(spans,key=lambda v:(v[0]-v[1],v[0],v[2])):
        conflicts = [(a,b) for a,b,_ in selected if left < b and a < right]
        if not conflicts or all((left,right) == r for r in conflicts):
            selected.append((left,right,key))
    result = {}
    for left,_,key in sorted(selected):
        result.setdefault(key,left)
    return [(left,key) for key,left in result.items()]


def relation(claim):
    text = normalized(claim).strip().rstrip("。.")
    threshold = re.search(r"至少\s*(高|低|增长|增加|下降|减少)(?:了)?\s*([0-9]+(?:\.[0-9]+)?)\s*(个百分点|分|%)$",text)
    if threshold:
        switch = threshold[1] in {"低","下降","减少"}
        return "le" if switch else "ge", "relative" if threshold[3]=="%" else "points", Decimal(threshold[2])
    tail = re.search(r"([高低])(?:。)?$", text)
    if tail:
        return "gt" if tail[1]=="高" else "lt", "order", None
    anywhere = re.search(r"(高于|低于)",text)
    if anywhere:
        return "gt" if anywhere[1]=="高于" else "lt", "order", None
    return None


def paper_candidates(case, tables):
    paper = tables[case.table].paper
    return [t for t in tables.values() if t.paper == paper]


def hint_score(claim, table):
    text = normalized(claim)
    direct = int(bool(re.search(rf"(?:table|表)\s*{table.table}\b",text)))
    identified_columns = matches(claim,table.columns,column=True)
    cue_count = sum(normalized(hint) in text for hint in table.hints)
    return direct, int(len(identified_columns)==1), cue_count


def order_roles(claim, row_matches):
    r = [k for _,k in row_matches]
    if len(r) != 2:
        return None
    if re.search(r"^(把|以|若|如果|先|相比|相较|用|相对|对照)|作分母",normalized(claim).lstrip()):
        return r[1],r[0]
    return r[0],r[1]


def rules(claim, source):
    ranked = sorted(source,key=lambda t:hint_score(claim,t),reverse=True)
    if len(ranked)>1 and hint_score(claim,ranked[0])==hint_score(claim,ranked[1]):
        return None
    t = ranked[0]
    found = order_roles(claim,matches(claim,t.rows))
    cols = matches(claim,t.columns,column=True)
    if found is None or len(cols)!=1:
        return None
    return t.id,*found,cols[0][1]


def verify_links(pick, tables, supplied, claim):
    if pick is None:
        return None,"abstain"
    t,a,b,k = pick
    if t not in {tab.id for tab in supplied} or a == b:
        return None,"invalid_ids"
    table = tables[t]
    known = rules(claim,supplied)
    if known is not None and pick != known:
        return None,"conflicts_with_exact_anchors"
    expected_columns = matches(claim,table.columns,column=True)
    if len(expected_columns)==1 and k!=expected_columns[0][1]:
        return None,"conflicts_with_exact_column"
    known_rows = matches(claim,table.rows)
    if any(name not in {a,b} for _,name in known_rows):
        return None,"conflicts_with_exact_row"
    better = max(supplied,key=lambda tab:hint_score(claim,tab))
    if hint_score(claim,better) > hint_score(claim,table) and hint_score(claim,better)[0:2] > hint_score(claim,table)[0:2]:
        return None,"conflicts_with_explicit_table_or_column"
    values = table.values(a,b,k)
    if values is None:
        return None,"missing_cell"
    return values,None


def verdict(spec, values):
    direction, unit, limit = spec
    a,b = values
    delta = a-b
    if unit=="order":
        return SUPPORT if ((delta>0) if direction=="gt" else (delta<0)) else REFUTE
    margin = delta if direction=="ge" else -delta
    if unit=="relative":
        if b<=0:
            return INSUFFICIENT
        ok = 100*margin >= limit*b
    else:
        ok = margin >= limit
    return SUPPORT if ok else REFUTE


def gold(case,tables):
    values = tables[case.table].values(case.target,case.baseline,case.column)
    return verdict(case.spec,values) if values else INSUFFICIENT


def evaluate_selection(case, pick, tables, source):
    values, reason = verify_links(pick,tables,source,case.claim)
    spec = relation(case.claim)
    if values is None or spec is None:
        return dict(label=INSUFFICIENT, evidence=None, reason=reason or "unknown_predicate")
    label = verdict(spec,values)
    return dict(label=label,evidence=list(pick) if label!=INSUFFICIENT else None,
                actual_values=[str(v) for v in values],reason="verified")


def model_menu(case, source):
    public = []
    index = []
    rng = Random(f"{SEED}/{case.id}/{len(source)}")
    for t in rng.sample(source,k=len(source)):
        rows = rng.sample(t.rows,k=len(t.rows))
        cols = rng.sample(t.columns,k=len(t.columns))
        public.append({
            "t":len(public)+1,"scope":f"Table {t.table}, {t.context}",
            "rows":[f"{i}. {n} ({'; '.join([d,*a])})" for i,(n,d,a,_) in enumerate(rows,1)],
            "cols":[f"{i}. {n} ({'; '.join([d,*a])})" for i,(n,d,a) in enumerate(cols,1)],
        })
        index.append((t.id,[r[0] for r in rows],[r[0] for r in cols]))
    return {"claim":case.claim,"tables":public},index


def unpack(payload,index):
    t,a,b,c = (payload.get(k) for k in "tabc")
    if (t,a,b,c)==(0,0,0,0):
        return None,"model_abstain"
    if any(type(x) is not int for x in (t,a,b,c)) or not 1<=t<=len(index):
        return None,"invalid_ids"
    key,rows,cols = index[t-1]
    if not (1<=a<=len(rows) and 1<=b<=len(rows) and 1<=c<=len(cols) and a!=b):
        return None,"invalid_ids"
    return (key,rows[a-1],rows[b-1],cols[c-1]),None


def call_model(model, menu, index):
    schema = {"type":"object","properties":{
        "t":{"enum":list(range(len(index)+1))},
        "a":{"enum":list(range(max(len(i[1]) for i in index)+1))},
        "b":{"enum":list(range(max(len(i[1]) for i in index)+1))},
        "c":{"enum":list(range(max(len(i[2]) for i in index)+1))}},
        "required":list("tabc"),"additionalProperties":False}
    answer = model.create_chat_completion(
        messages=[{"role":"system","content":SYSTEM},
                  {"role":"user","content":json.dumps(menu,ensure_ascii=False,separators=(",",":"))}],
        temperature=0, seed=SEED, max_tokens=40,
        response_format={"type":"json_object","schema":schema})
    message = answer["choices"][0]["message"]["content"]
    try:
        payload = json.loads(message)
        if not isinstance(payload,dict):
            raise TypeError("not an object")
        pick,error = unpack(payload,index)
    except (ValueError,TypeError) as exc:
        pick,error = None,f"parse: {exc}"
    return pick,error,message,answer.get("usage")


def validate(cases,tables):
    assert len(cases)==len({c.id for c in cases})
    assert len(cases)==len({c.claim for c in cases})
    for case in cases:
        assert relation(case.claim)==case.spec,(case.id,relation(case.claim),case.spec)
        assert TABLE_SPLIT[tables[case.table].paper]==case.split,case.id
        assert case.column in {c[0] for c in tables[case.table].columns},case.id
    test = [c for c in cases if c.split=="test"]
    assert Counter(c.group for c in test)=={"alias":20,"role":20,"missing":20}


def key_hash(files):
    h = sha256()
    for path in files:
        h.update(Path(path).read_bytes())
    return h.hexdigest()


def run(args):
    cases,tables = cases_from_file(),read_tables()
    validate(cases,tables)
    selections = sorted(cases,key=lambda c:(c.split!="dev",c.id))
    if args.only!="all":
        selections = [c for c in selections if c.split==args.only]
    stages = ("given","multi") if args.stage=="both" else (args.stage,)
    if args.arm=="rules":
        model = None
    else:
        from llama_cpp import Llama
        model = Llama(model_path=str(args.model),n_ctx=2048,n_batch=256,n_gpu_layers=-1,verbose=False)
    destination = Path("runs") / f"{args.arm}.jsonl"
    digest = key_hash(["experiment.py","data/claims.txt","data/tables.json"])
    existing = [json.loads(x) for x in destination.read_text().splitlines()] if destination.exists() else []
    settings = {"recipe":digest,"model":args.model.name if args.model else None}
    if any(r["settings"]!=settings for r in existing):
        raise ValueError("Existing rows use settings different from the current recipe.")
    done = {(r["id"],r["stage"]) for r in existing}
    tasks = [(case,stage) for stage in stages for case in selections if (case.id,stage) not in done]
    print(f"{args.arm} pending {len(tasks)}",flush=True)
    with destination.open("a",encoding="utf-8") as out:
        for i,(c,stage) in enumerate(tasks,1):
            start = perf_counter()
            source = [tables[c.table]] if stage=="given" else paper_candidates(c,tables)
            if model is None:
                pick,error,raw,usage = rules(c.claim,source),None,None,None
            else:
                menu,index = model_menu(c,source)
                pick,error,raw,usage = call_model(model,menu,index)
            answer = evaluate_selection(c,pick,tables,source)
            elapsed = perf_counter()-start
            gold_label = gold(c,tables)
            record = dict(id=c.id,paper=tables[c.table].paper,group=c.group,split=c.split,
                          stage=stage,settings=settings,selection=pick,expected=c.evidence,
                          gold=gold_label,result=answer,model_raw=raw,model_error=error,
                          usage=usage,seconds=elapsed,candidates=[t.id for t in source])
            out.write(json.dumps(record,ensure_ascii=False)+"\n")
            out.flush()
            if i%12==0 or i==len(tasks):
                print(f"{args.arm} persisted {i}/{len(tasks)} ({c.id} {stage})",flush=True)


def metrics(rows):
    n = len(rows)
    valid = [x for x in rows if x["gold"]!=INSUFFICIENT]
    non_support = [x for x in rows if x["gold"]!=SUPPORT]
    correct = lambda x: x["gold"]==x["result"]["label"]
    grounded = lambda x: x["expected"]==x["result"]["evidence"]
    times = sorted(x["seconds"] for x in rows)
    return {
        "n":n,"verdict":sum(correct(x) for x in rows),
        "evidence":sum(grounded(x) for x in valid),"evidence_n":len(valid),
        "raw_link":sum(x["expected"]==x["selection"] for x in valid),
        "raw_table":sum(x["selection"] is not None and x["expected"][0]==x["selection"][0] for x in valid),
        "joint":sum(correct(x) and (x["gold"]==INSUFFICIENT or grounded(x)) for x in rows),
        "non_support_n":len(non_support),
        "false_support":sum(x["result"]["label"]==SUPPORT for x in non_support),
        "answerable_abstained":sum(x["result"]["label"]==INSUFFICIENT for x in valid),
        "mean_s":mean(times),"p50_s":median(times),"p95_s":times[(95*n+99)//100-1],
        "model_codes":dict(Counter(x["model_error"] for x in rows if x["model_error"])),
        "guard_codes":dict(Counter(x["result"]["reason"] for x in rows)),
    }


def summarize():
    reports={}
    for f in sorted(Path("runs").glob("*.jsonl")):
        rows=[json.loads(x) for x in f.read_text().splitlines() if x]
        if len(rows)!=len({(x["id"],x["stage"]) for x in rows}):
            raise ValueError(f"Duplicate observations in {f}")
        reports[f.stem]={}
        for stage in ("given","multi"):
            test=[r for r in rows if r["stage"]==stage and r["split"]=="test"]
            if test:
                reports[f.stem][stage]={"overall":metrics(test)}
                for g in ("alias","role","missing"):
                    sample=[r for r in test if r["group"]==g]
                    if sample:
                        reports[f.stem][stage][g]=metrics(sample)
    print(json.dumps(reports,ensure_ascii=False,indent=2))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("arm",choices=["rules","qwen9b","cascade8b","summary"])
    cli.add_argument("--model",type=Path)
    cli.add_argument("--only",choices=["all","dev","test"],default="all")
    cli.add_argument("--stage",choices=["both","given","multi"],default="both")
    args = cli.parse_args()
    if args.arm in {"qwen9b","cascade8b"} and args.model is None:
        cli.error("Model path required")
    if args.arm=="summary":
        summarize()
    else:
        run(args)


if __name__=="__main__":
    main()
