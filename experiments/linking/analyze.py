"""Audit the completed run and report comparisons on identical claim IDs."""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from experiment import (
    INSUFFICIENT,
    SUPPORT,
    cases_from_file,
    evaluate_selection,
    gold,
    hint_score,
    key_hash,
    metrics,
    model_menu,
    paper_candidates,
    read_tables,
    rules,
    unpack,
    validate,
)


STAGES = ("given", "multi")
ARMS = ("rules", "qwen9b", "cascade8b")
GROUPS = ("alias", "role", "missing")


def read_jsonl(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def joint_hit(row):
    return row["result"]["label"] == row["gold"] and (
        row["gold"] == INSUFFICIENT or row["result"]["evidence"] == row["expected"]
    )


def valid_sources(case, stage, tables):
    if stage == "given":
        return [tables[case.table]]
    return paper_candidates(case, tables)


def verified_runs(cases, tables):
    expected_keys = {(case.id, stage) for case in cases for stage in STAGES}
    expected_recipe = key_hash(["experiment.py", "data/claims.txt", "data/tables.json"])
    by_arm = {}
    for arm in ARMS:
        records = read_jsonl(Path("runs") / f"{arm}.jsonl")
        mapped = {(row["id"], row["stage"]): row for row in records}
        if len(records) != len(expected_keys) or mapped.keys() != expected_keys:
            raise ValueError(f"Incomplete or duplicate rows for {arm}: {len(records)}")
        if len({row["settings"]["model"] for row in records}) != 1:
            raise ValueError(f"Model changed during {arm}")
        for case in cases:
            for stage in STAGES:
                key = case.id, stage
                row = mapped[key]
                source = valid_sources(case, stage, tables)
                assert row["split"] == case.split, (arm, key)
                assert row["paper"] == tables[case.table].paper, (arm, key)
                assert row["group"] == case.group, (arm, key)
                assert row["settings"]["recipe"] == expected_recipe, (arm, key)
                assert row["expected"] == list(case.evidence), (arm, key)
                assert row["gold"] == gold(case, tables), (arm, key)
                assert row["candidates"] == [table.id for table in source], (arm, key)
                assert isinstance(row["seconds"], (float, int)) and row["seconds"] > 0, (arm, key)
                if arm == "rules":
                    pick = rules(case.claim, source)
                else:
                    _, index = model_menu(case, source)
                    try:
                        payload = json.loads(row["model_raw"])
                        if not isinstance(payload, dict):
                            raise TypeError("not an object")
                        pick, error = unpack(payload, index)
                    except (ValueError, TypeError) as exc:
                        pick, error = None, f"parse: {exc}"
                    assert row["model_error"] == error, (arm, key)
                assert row["selection"] == (list(pick) if pick else None), (arm, key)
                assert row["result"] == evaluate_selection(case, pick, tables, source), (arm, key)
        by_arm[arm] = mapped
    return by_arm


def routes(rule_rows, model_rows):
    decisions = {}
    for key, row in rule_rows.items():
        if row["selection"] is not None:
            decisions[key] = dict(row, model_called=False)
        else:
            alternative = model_rows[key]
            seconds = row["seconds"] + alternative["seconds"]
            decisions[key] = dict(alternative, seconds=seconds, model_called=True)
    return decisions


def comparison(keys, baseline, candidate):
    states = Counter((joint_hit(baseline[key]), joint_hit(candidate[key])) for key in keys)
    return {
        "gained": states[(False, True)],
        "lost": states[(True, False)],
        "both_correct": states[(True, True)],
        "both_wrong": states[(False, False)],
    }


def characterize_link(row):
    if row["selection"] is None:
        return row["model_error"] or "abstain"
    t, a, b, c = row["selection"]
    t_gold, a_gold, b_gold, c_gold = row["expected"]
    if t != t_gold:
        return "wrong_table"
    if c != c_gold:
        return "wrong_column"
    if a == b_gold and b == a_gold:
        return "role_swap"
    if (a, b) != (a_gold, b_gold):
        return "wrong_row_identity"
    return "exact"


def link_components(rows):
    eligible = [row for row in rows if row["gold"] != INSUFFICIENT]
    selected = [row for row in eligible if row["selection"] is not None]
    return {
        "n": len(eligible),
        "table_exact": sum(row["selection"][0] == row["expected"][0] for row in selected),
        "table_and_roles_exact": sum(row["selection"][:3] == row["expected"][:3] for row in selected),
        "full_exact": sum(row["selection"] == row["expected"] for row in selected),
    }


def evidence_pool(cases, tables):
    available = []
    for case in cases:
        if gold(case, tables) == INSUFFICIENT:
            continue
        source = valid_sources(case, "multi", tables)
        valid = [t.id for t in source if t.values(case.target, case.baseline, case.column) is not None]
        assert case.table in valid, case.id
        scores = {t.id: hint_score(case.claim, t) for t in source}
        top = [t for t, v in scores.items() if v == max(scores.values())]
        state = "correct" if top == [case.table] else "wrong" if len(top) == 1 else "tie"
        oracle = evaluate_selection(case, case.evidence, tables, source)
        available.append({
            "id": case.id,
            "gold_table": case.table,
            "top": top,
            "top_state": state,
            "gold_link_passes_guard": oracle["evidence"] == list(case.evidence),
            "gold_link_guard_reason": oracle["reason"],
        })
    return available


def main():
    cases, tables = cases_from_file(), read_tables()
    validate(cases, tables)
    arms = verified_runs(cases, tables)
    routed = {
        f"rules_then_{arm}": routes(arms["rules"], rows)
        for arm, rows in arms.items() if arm != "rules"
    }
    arms.update(routed)
    test = [case for case in cases if case.split == "test"]
    dev = [case for case in cases if case.split == "dev"]
    report = {
        "n_test": len(test), "n_dev": len(dev), "n_tables": len(tables),
        "test_label_counts": dict(Counter(gold(case, tables) for case in test)),
        "candidate_pool": evidence_pool(test, tables),
        "dev_outcomes": {},
        "test_outcomes": {},
        "paired": {},
        "cross_stage": {},
        "false_supports": {},
    }
    for arm, records in arms.items():
        is_routed = arm in routed
        report["dev_outcomes"][arm] = {
            stage: metrics([records[(case.id, stage)] for case in dev])
            for stage in STAGES
        }
        report["test_outcomes"][arm] = {}
        report["false_supports"][arm] = {}
        for stage in STAGES:
            all_rows = [records[(case.id, stage)] for case in test]
            outcome = {
                "total": metrics(all_rows),
                "by_group": {
                    group: metrics([row for row in all_rows if row["group"] == group])
                    for group in GROUPS
                },
                "by_paper": {
                    paper: metrics([row for row in all_rows if row["paper"] == paper])
                    for paper in dict.fromkeys(row["paper"] for row in all_rows)
                },
                "by_raw_link": dict(Counter(characterize_link(row) for row in all_rows
                                            if row["gold"] != INSUFFICIENT)),
                "raw_link_components": link_components(all_rows),
                "unanswerable": dict(Counter(row["result"]["label"] for row in all_rows
                                             if row["gold"] == INSUFFICIENT)),
            }
            if is_routed:
                outcome["model_calls"] = sum(row["model_called"] for row in all_rows)
            report["test_outcomes"][arm][stage] = outcome
            report["false_supports"][arm][stage] = [
                row["id"] for row in all_rows
                if row["gold"] != SUPPORT and row["result"]["label"] == SUPPORT
            ]
        single = {(case.id, "pair"): records[(case.id, "given")] for case in test}
        multi = {(case.id, "pair"): records[(case.id, "multi")] for case in test}
        report["cross_stage"][arm] = comparison(single, single, multi)
    for base, target in (
        ("rules", "qwen9b"), ("rules", "cascade8b"), ("qwen9b", "cascade8b"),
        ("rules", "rules_then_qwen9b"), ("rules", "rules_then_cascade8b"),
        ("rules_then_qwen9b", "rules_then_cascade8b"),
    ):
        name = f"{base}__{target}"
        report["paired"][name] = {}
        for stage in STAGES:
            keys = [(case.id, stage) for case in test]
            report["paired"][name][stage] = comparison(keys, arms[base], arms[target])
    (Path("runs") / "audited_summary.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Checked {len(cases) * len(ARMS) * len(STAGES)} run rows")
    for method, results in report["test_outcomes"].items():
        for stage, spec in results.items():
            print(method, stage, json.dumps(spec["total"], ensure_ascii=False))


if __name__ == "__main__":
    main()
