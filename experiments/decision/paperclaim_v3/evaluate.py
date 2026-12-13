"""Fit a decision gate and compare policies on the same paper-disjoint benchmark."""
from __future__ import annotations

import argparse
from collections import Counter
from decimal import Decimal
import json
from pathlib import Path
import platform
from statistics import mean
from time import perf_counter

from .decision import Policy, ThresholdRow, choose_rule
from .infer import digest, read_rows, read_tables
from .pipeline import analyze, assess, can_repair, cheap_fields, direction_fields, features, repair_fields


ABSTAIN = {"prediction":"证据不足", "evidence":None}


def evidence_correct(case, result):
    evidence = result["evidence"]
    if case["gold"] == "证据不足":
        return evidence is None
    if not evidence or any(evidence[k] != case[k] for k in ("table_id","metric","direction")):
        return False
    if evidence["operation"] != case["claim_type"]:
        return False
    def decimal(value):
        return Decimal(str(value)) if value is not None else None

    expected = case["gold_evidence"]
    if decimal(evidence["threshold"]) != decimal(case["threshold"]):
        return False
    if case["claim_type"] == "delta_pp":
        observed_cells = {(evidence[k],decimal(evidence[f"{k}_value"])) for k in ("target","baseline")}
        expected_cells = {(case[k],decimal(expected[f"{k}_value"])) for k in ("target","baseline")}
        return observed_cells == expected_cells
    return all(evidence[k] == case[k]
               and decimal(evidence[f"{k}_value"]) == decimal(expected[f"{k}_value"])
               for k in ("target","baseline"))

def joint(case, result):
    return evidence_correct(case, result) and result["prediction"] == case["gold"]


def paper_split(cases):
    assignments = {}
    groups = {}
    for case in cases:
        paper, split, base = (case[key] for key in ("paper","split","base_claim_id"))
        if split not in {"train","dev","test"}:
            raise ValueError(f"Unexpected split {split}")
        if assignments.setdefault(paper, split) != split or groups.setdefault(base, split) != split:
            raise ValueError("Paper or base claim crosses splits")
    if set(assignments.values()) != {"train","dev","test"}:
        raise ValueError("Train, development and test papers are required")
    return assignments


def evaluate(cases, tables, model_rows, rules_only=False):
    assignments = paper_split(cases)
    drafts = {}
    for case in cases:
        table = tables[case["table_id"]]
        if table["paper"] != case["paper"]:
            raise ValueError("Case paper is inconsistent with source table")
        start = perf_counter()
        analysis = analyze(case["claim"], table)
        fields = cheap_fields(analysis)
        raw = assess(table, analysis, fields)
        signals = features(analysis, raw)
        elapsed = perf_counter() - start
        # A stronger purely deterministic comparator also applies explicit role order.
        start = perf_counter()
        ordered = direction_fields(analysis, fields)
        ordered_result = assess(table, analysis, ordered)
        ordered_time = elapsed + perf_counter()-start
        eligible = can_repair(analysis)
        raw_model = model_rows.get(case["claim_id"])
        if not rules_only and case["split"] != "train" and eligible and raw_model is None:
            raise ValueError(f"Missing measured repair for {case['claim_id']}")
        if raw_model:
            start = perf_counter()
            fallback = assess(table, analysis, repair_fields(raw_model["payload"], table))
            fallback_time = raw_model["seconds"] + perf_counter()-start
        else:
            fallback, fallback_time = ABSTAIN, 0.0
        drafts[case["claim_id"]] = dict(case=case, raw=raw, ordered=ordered_result, signals=signals,
                                       fallback=fallback, eligible=eligible, elapsed=elapsed,
                                       ordered_time=ordered_time, fallback_time=fallback_time)
    train = [(d["signals"],joint(d["case"],d["raw"])) for d in drafts.values()
             if d["case"]["split"] == "train" and d["raw"]["evidence"] is not None]
    if len({label for _, label in train}) != 2:
        raise ValueError("Decision training requires both correct and incorrect grounded drafts")
    policy = Policy.fit(train)
    development = [
        ThresholdRow(policy.probability(d["signals"]), d["raw"]["evidence"] is not None,
                     d["eligible"], joint(d["case"],d["raw"]), joint(d["case"],d["fallback"]))
        for d in drafts.values() if d["case"]["split"] == "dev"
    ]
    if not rules_only:
        policy = policy.calibrate(development)
    # Use the serialized weights for the held-out evaluation.
    policy = Policy.from_dict(policy.to_dict())
    by_arm = {}
    outputs = []
    for d in drafts.values():
        case = d["case"]
        if case["split"] != "test":
            continue
        grounded = d["raw"]["evidence"] is not None
        allowed = d["eligible"]
        arms = {
            "first_mention_rules":("ACCEPT" if grounded else "ABSTAIN", d["raw"], d["elapsed"]),
            "direction_aware_rules":("ACCEPT" if d["ordered"]["evidence"] else "ABSTAIN",
                                     d["ordered"],d["ordered_time"]),
        }
        if not rules_only:
            start = perf_counter()
            model_action = policy.choose(d["signals"],can_accept=grounded,can_repair=allowed)
            decision_seconds = perf_counter()-start
            actions = {
                "always_9b":("REPAIR" if allowed else "ABSTAIN",0),
                "fixed_guard_then_9b":(choose_rule(can_accept=grounded and not d["signals"]["reverse_cue"],
                                                   can_repair=allowed),0),
                "learned_decision":(model_action,decision_seconds),
            }
            for arm,(action,overhead) in actions.items():
                result = {"ACCEPT":d["raw"], "REPAIR":d["fallback"], "ABSTAIN":ABSTAIN}[action]
                seconds = d["elapsed"] + overhead + (d["fallback_time"] if action=="REPAIR" else 0)
                arms[arm] = action,result,seconds
        for arm,(action,result,seconds) in arms.items():
            row = {
                "claim_id":case["claim_id"], "base_claim_id":case["base_claim_id"],
                "paper":case["paper"], "variant":case["variant"], "claim_type":case["claim_type"],
                "arm":arm, "action":action, "gold":case["gold"],
                "prediction":result["prediction"], "evidence":result["evidence"],
                "evidence_correct":evidence_correct(case,result), "joint_correct":joint(case,result),
                "seconds":seconds,
            }
            outputs.append(row)
            by_arm.setdefault(arm,[]).append(row)
    summary = {}
    for arm, rows in by_arm.items():
        supported = [r for r in rows if r["gold"]!="支持"]
        numeric = [r for r in rows if r["gold"]!="证据不足"]
        summary[arm] = {
            "n": len(rows), "correct":sum(r["gold"]==r["prediction"] for r in rows),
            "joint_correct":sum(r["joint_correct"] for r in rows),
            "correct_numeric_evidence":sum(r["evidence_correct"] for r in numeric),
            "numeric_evidence_n":len(numeric),
            "incorrect_support":sum(r["prediction"]=="支持" for r in supported),
            "non_support_n":len(supported),
            "mean_seconds":mean(r["seconds"] for r in rows),
            "actions":dict(Counter(r["action"] for r in rows)),
            "heldout_wording_joint_correct":sum(r["joint_correct"] for r in rows if r["variant"]=="heldout_paraphrase"),
            "heldout_wording_n":sum(r["variant"]=="heldout_paraphrase" for r in rows),
        }
    summary = dict(papers=assignments, split_counts=dict(Counter(c["split"] for c in cases)),
                   train_grounded_examples=len(train), train_correct_drafts=sum(label for _,label in train),
                   dev_calibration_examples=len(development) if not rules_only else 0,
                   decision_threshold=policy.threshold if not rules_only else None,
                   measured_repairs_by_split=dict(Counter(r["split"] for r in model_rows.values())),
                   model_output_errors=sum(bool(r.get("error")) for r in model_rows.values()),
                   test_unique_base_claims=len({r["base_claim_id"] for r in outputs}),
                   measured_model_rows=len(model_rows), arms=summary)
    return policy, summary, outputs


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--claims",type=Path,default=Path("data/claims.jsonl"))
    args.add_argument("--tables",type=Path,default=Path("data/tables.json"))
    args.add_argument("--model-rows",type=Path,default=Path("artifacts/model_repair.jsonl"))
    args.add_argument("--out",type=Path,default=Path("artifacts"))
    args.add_argument("--rules-only",action="store_true")
    paths = args.parse_args()
    claims = read_rows(paths.claims)
    tables = read_tables(paths.tables)
    raw_observations = [] if paths.rules_only else read_rows(paths.model_rows)
    model_rows = {r["claim_id"]:r for r in raw_observations}
    if len(model_rows) != len(raw_observations):
        args.error("Duplicate observations for the same claim.")
    if len({json.dumps(r["provenance"], sort_keys=True) for r in raw_observations}) > 1:
        args.error("Inconsistent repair model settings.")
    claims_sha, tables_sha = digest(paths.claims), digest(paths.tables)
    for row in model_rows.values():
        provenance = row["provenance"]
        if (provenance["claims_sha256"],provenance["tables_sha256"]) != (claims_sha,tables_sha):
            args.error("Model observations do not correspond to the selected benchmark inputs.")
    policy,summary,results = evaluate(claims,tables,model_rows,paths.rules_only)
    summary.update(claims_sha256=claims_sha,tables_sha256=tables_sha,
                   inference_sha256=digest(paths.model_rows) if model_rows else None,
                   system=platform.platform(),python=platform.python_version())
    paths.out.mkdir(exist_ok=True,parents=True)
    (paths.out/"summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    if not paths.rules_only:
        (paths.out/"decision_policy.json").write_text(json.dumps(policy.to_dict(),indent=2)+"\n",encoding="utf-8")
    (paths.out/"results.jsonl").write_text("".join(json.dumps(row,ensure_ascii=False)+"\n" for row in results),encoding="utf-8")
    print(json.dumps(summary,ensure_ascii=False,indent=2))


if __name__ == "__main__":
    main()
