"""Check one claim against an explicitly selected table."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from time import perf_counter

from .decision import Policy
from .infer import predict, read_tables
from .pipeline import (analyze, assess, can_repair, cheap_fields, direction_fields,
                       features, repair_fields)


def check(claim, table, policy=None, repair_model=None):
    start = perf_counter()
    prefix = re.match(r"^《([^》]+)》\s*(Table\s+\d+)", claim, flags=re.I)
    if prefix and (prefix[1].casefold() != table["paper_title"].casefold()
                   or " ".join(prefix[2].casefold().split()) != table["table_no"].casefold()):
        return {"prediction":"证据不足","evidence":None,"action":"ABSTAIN",
                "reason":"主张引用的论文或表号与指定表不一致","seconds":perf_counter()-start}
    analysis = analyze(claim, table)
    fields = cheap_fields(analysis)
    if policy is None:
        result = assess(table, analysis, direction_fields(analysis, fields))
        action = "ACCEPT" if result["evidence"] else "ABSTAIN"
        return dict(result, action=action, seconds=perf_counter()-start)
    draft = assess(table, analysis, fields)
    signals = features(analysis, draft)
    action = policy.choose(signals, can_accept=draft["evidence"] is not None,
                           can_repair=can_repair(analysis))
    result = draft
    details = {}
    if action == "REPAIR" and repair_model:
        observed = predict(repair_model(), analysis, table)
        result = assess(table, analysis, repair_fields(observed["payload"], table))
        details["model_error"] = observed["error"]
    elif action != "ACCEPT":
        if action == "REPAIR":
            details["reason"] = "补查需要指定本地模型"
        action = "ABSTAIN"
        result = {"prediction":"证据不足","evidence":None}
    return dict(result, action=action, accept_score=policy.probability(signals),
                threshold=policy.threshold, seconds=perf_counter()-start, **details)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("claim")
    parser.add_argument("--table-id", required=True)
    parser.add_argument("--tables", default=Path("data/tables.json"),type=Path)
    parser.add_argument("--policy",type=Path)
    parser.add_argument("--model",type=Path)
    args = parser.parse_args()
    tables = read_tables(args.tables)
    if args.table_id not in tables:
        parser.error("Unknown table ID.")
    if args.model and not args.policy:
        parser.error("--model is used with a trained --policy.")
    policy = Policy.from_dict(json.loads(args.policy.read_text())) if args.policy else None

    def load_model():
        from llama_cpp import Llama
        return Llama(model_path=str(args.model), n_ctx=2048, n_batch=256,
                     n_gpu_layers=-1, verbose=False)

    result = check(args.claim, tables[args.table_id], policy, load_model if args.model else None)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
