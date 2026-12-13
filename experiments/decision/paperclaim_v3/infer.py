"""Run local model repairs, preserving raw predictions and measured latency."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

from .pipeline import analyze, can_repair, menus


PROMPT = (
    "链接表格实体，只输出 JSON。target 是主张的被比较方法，baseline 是参照方法，"
    "metric 是指标。无参照或无法确定时填 null。只能使用候选 ID。"
    "例：与青组相比，红组的指标更高，红组是 target，青组是 baseline。"
)


def read_rows(path):
    with Path(path).open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def read_tables(path):
    return {t["table_id"]:t for t in json.loads(Path(path).read_text(encoding="utf-8"))}


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def predict(model, analysis, table):
    methods, metrics = menus(table)
    schema = {"type":"object", "properties":{
        "target":{"enum":[*methods, None]}, "baseline":{"enum":[*methods,None]},
        "metric":{"enum":[*metrics,None]}},
        "required":["target","baseline","metric"], "additionalProperties":False}
    user_message = json.dumps({"claim":analysis.core,"rows":methods,"columns":metrics}, ensure_ascii=False)
    start = perf_counter()
    answer = model.create_chat_completion(
        messages=[{"role":"system","content":PROMPT},{"role":"user","content":user_message}],
        temperature=0, seed=20261206, max_tokens=64,
        response_format={"type":"json_object","schema":schema})
    elapsed = perf_counter()-start
    raw = answer["choices"][0]["message"]["content"]
    try:
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise ValueError("Model did not return a JSON object")
        error = None
    except (ValueError, TypeError) as exc:
        payload = {}
        error = str(exc)
    return dict(payload=payload, raw=raw, error=error, seconds=elapsed, usage=answer.get("usage"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--claims", type=Path, default=Path("data/claims.jsonl"))
    parser.add_argument("--tables", type=Path, default=Path("data/tables.json"))
    parser.add_argument("--out", type=Path, default=Path("artifacts/model_repair.jsonl"))
    parser.add_argument("--gpu-layers", type=int, default=-1)
    parser.add_argument("--context", type=int, default=2048)
    args = parser.parse_args()
    existing = read_rows(args.out) if args.out.exists() else []
    tables = read_tables(args.tables)
    checksums = dict(claims_sha256=digest(args.claims), tables_sha256=digest(args.tables),
                     model_id=args.model.name, model_sha256=digest(args.model),
                     recipe_sha256=digest(__file__), gpu_layers=args.gpu_layers, context=args.context)
    if any(row["provenance"] != checksums for row in existing):
        parser.error("Existing output belongs to different inputs or model settings.")
    done = {row["claim_id"] for row in existing}
    cases = [(case, analyze(case["claim"], tables[case["table_id"]]))
             for case in read_rows(args.claims) if case["split"] in {"dev","test"}]
    eligible = [(case, analysis) for case, analysis in cases if can_repair(analysis)]
    remaining = [(case, analysis) for case, analysis in eligible if case["claim_id"] not in done]
    print(f"Repair eligibility {len(eligible)}/{len(cases)}. Pending {len(remaining)}.", flush=True)
    if not remaining:
        return
    from llama_cpp import Llama
    model = Llama(model_path=str(args.model), n_ctx=args.context, n_batch=256,
                  n_gpu_layers=args.gpu_layers, verbose=False)
    args.out.parent.mkdir(exist_ok=True, parents=True)
    with args.out.open("a",encoding="utf-8") as out:
        for i,(case, analysis) in enumerate(remaining, 1):
            row = predict(model, analysis, tables[case["table_id"]])
            row.update(claim_id=case["claim_id"], split=case["split"], provenance=checksums)
            out.write(json.dumps(row, ensure_ascii=False)+"\n")
            out.flush()
            if i % 8 == 0 or i == len(remaining):
                print(f"{i}/{len(remaining)} persisted.", flush=True)


if __name__ == "__main__":
    main()
