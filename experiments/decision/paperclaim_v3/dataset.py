"""Generate split-isolated, table-grounded numeric claims and validate their wording."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter, defaultdict
from decimal import ROUND_DOWN, Decimal
from itertools import permutations
from pathlib import Path

SEED = 20261206
LABELS = ("支持", "不支持", "证据不足")
PAPER_SPLITS = {
    "train": ("raganything", "attention", "lora", "bert"),
    "dev": ("dpo",),
    "test": ("rag", "qlora"),
}
OPERATIONS = ("order", "absolute", "threshold_ge", "relative", "delta_pp")
CASES_PER_LABEL = 6
PARTITION = {paper: split for split, papers in PAPER_SPLITS.items() for paper in papers}
LABEL_SOURCE = "automatically_computed_from_curated_table"


def digest(value):
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def cell(table, method, metric):
    value = table["values"].get(method, {}).get(metric)
    return Decimal(str(value)) if value is not None else None


def number(value):
    return format(value.normalize(), "f")


def evidence_and_label(table, spec):
    """Score by table cells with Decimal arithmetic, regardless of source variant."""
    operation = spec["claim_type"]
    a = cell(table, spec["target"], spec["metric"])
    b = cell(table, spec["baseline"], spec["metric"])
    evidence = dict(table_id=table["table_id"], page=table.get("page"), row=spec["target"],
                    baseline_row=spec["baseline"], column=spec["metric"],
                    target_value=number(a) if a is not None else None,
                    baseline_value=number(b) if b is not None else None)
    if a is None or (operation != "absolute" and b is None):
        return evidence, "证据不足"
    threshold = Decimal(spec["threshold"]) if spec["threshold"] is not None else None
    if operation == "absolute":
        return evidence, LABELS[int(a != threshold)]
    signed_gap = (a - b) if spec["direction"] == "gt" else (b - a)
    if operation == "order":
        supported = signed_gap > 0
    elif operation == "threshold_ge":
        supported = signed_gap >= threshold
    elif operation == "relative":
        if b <= 0:
            return evidence, "证据不足"
        # Cross-multiply to avoid rounding at the threshold.
        supported = 100 * signed_gap >= threshold * b
    elif operation == "delta_pp":
        supported = abs(a - b) == threshold
    else:
        raise ValueError(f"未知操作 {operation}")
    return evidence, LABELS[int(not supported)]


def _spec(table, operation, target, baseline, metric, threshold=None, direction=None):
    unit = {"relative": "%", "threshold_ge": "pp", "delta_pp": "pp"}.get(operation, table["unit"])
    return dict(table_id=table["table_id"], target=target, baseline=baseline, metric=metric,
                claim_type=operation, threshold=number(threshold) if threshold is not None else None,
                direction=direction, minimum=operation == "relative", comparison_unit=unit)


def _known_candidates(table):
    for metric in table["comparison_metrics"]:
        readings = [(name, cell(table, name, metric)) for name in table["methods"]]
        present = [(name, value) for name, value in readings if value is not None]
        for method, value in present:
            yield _spec(table, "absolute", method, None, metric, value)
            yield _spec(table, "absolute", method, None, metric, value + 1)
        for (target, a), (baseline, b) in permutations(present, 2):
            if a == b:
                continue
            for direction in ("gt", "lt"):
                yield _spec(table, "order", target, baseline, metric, direction=direction)
            direction = "gt" if a > b else "lt"
            gap = abs(a - b)
            if table["unit"] == "%":
                yield _spec(table, "threshold_ge", target, baseline, metric, gap, direction)
                yield _spec(table, "threshold_ge", target, baseline, metric, gap + 1, direction)
                yield _spec(table, "delta_pp", target, baseline, metric, gap)
                yield _spec(table, "delta_pp", target, baseline, metric, gap + 1)
            if b > 0:
                change = (100 * gap / b).quantize(Decimal("0.1"), rounding=ROUND_DOWN)
                if change > 0:
                    yield _spec(table, "relative", target, baseline, metric, change, direction)
                    yield _spec(table, "relative", target, baseline, metric, change + 2, direction)


def _missing_candidate(table, spec):
    # Keep one authentic near-neighbor as a distractor for the unreported variant.
    slot = "baseline" if spec["baseline"] and int(digest(spec)[0], 16) % 2 else "target"
    display = table["method_display"].get(spec[slot], spec[slot])
    method = f"{display}-XL"
    while method in table["methods"] or method in table["method_display"].values():
        method += "-XL"
    return dict(spec, **{slot: method})


def _dedupe_key(spec):
    fields = dict(spec)
    # A > B has the same truth conditions as B < A, and a gap is symmetric.
    if fields["claim_type"] == "order" and fields["direction"] == "lt":
        fields["target"], fields["baseline"] = fields["baseline"], fields["target"]
        fields["direction"] = "gt"
    if fields["claim_type"] == "delta_pp":
        fields["target"], fields["baseline"] = sorted((fields["target"], fields["baseline"]))
    return digest(fields)


def _candidates_by_label(tables):
    pools = defaultdict(dict)
    for table in sorted(tables, key=lambda t: t["table_id"]):
        for candidate in _known_candidates(table):
            for spec in (candidate, _missing_candidate(table, candidate)):
                _, label = evidence_and_label(table, spec)
                group = (label, spec["claim_type"])
                pools[group].setdefault(_dedupe_key(spec), spec)
    return pools


def _select(paper, tables):
    pools = _candidates_by_label(tables)
    for label in LABELS:
        ranked = {
            operation: sorted(pools[label, operation].values(),
                              key=lambda spec: digest([SEED, spec]))
            for operation in OPERATIONS if pools[label, operation]
        }
        # Rotate which operation receives the extra samples by paper and label.
        offset = int(digest([SEED, paper, label])[:4], 16) % len(OPERATIONS)
        order = OPERATIONS[offset:] + OPERATIONS[:offset]
        positions = [(index, op) for index in range(CASES_PER_LABEL) for op in order
                     if index < len(ranked.get(op, ()))]
        if len(positions) < CASES_PER_LABEL:
            raise ValueError(f"{paper} 的 {label} 候选不足")
        for index, op in positions[:CASES_PER_LABEL]:
            yield ranked[op][index]


# Render the paraphrases; verification below uses separate parsing patterns.
def _render(table, spec, variant):
    method_display, metric_display = table["method_display"], table["metric_display"]
    a = method_display.get(spec["target"], spec["target"])
    b = method_display.get(spec["baseline"], spec["baseline"])
    k = metric_display.get(spec["metric"], spec["metric"])
    n, unit = spec["threshold"], spec["comparison_unit"]
    scalar = f"{n}%" if unit == "%" else f"{n} {unit}"
    higher = spec["direction"] == "gt"
    d = "高" if higher else "低"
    pp = "高出" if higher else "低于"
    hold_pp = "高出" if higher else "低了"
    change = "增加" if higher else "下降"
    synonym = "上升" if higher else "下降"
    hold_relative = "增长" if higher else "减少"

    forms = {
        "order": (f"{a} 的 {k} {d}于 {b}", f"与 {b} 相比，{a} 的 {k} 更{d}",
                  f"对照 {b}，{a} 在 {k} 上的数值更{d}"),
        "absolute": (f"{a} 的 {k} 为 {scalar}", f"在 {k} 上，{a} 的数值是 {scalar}",
                     f"{k} 一项中，记录的 {a} 数值为 {scalar}"),
        "threshold_ge": (f"{a} 的 {k} 比 {b} 至少{d} {n} 个百分点",
                         f"和 {b} 比，{a} 的 {k} {pp}不少于 {n} 个百分点",
                         f"以 {b} 作参照，{a} 的 {k} {hold_pp}至少 {n} 个百分点"),
        "relative": (f"{a} 的 {k} 比 {b} 至少{change} {n}%",
                     f"若以 {b} 为基准，{a} 的 {k} 至少{synonym} {n}%",
                     f"以 {b} 的 {k} 作分母，{a} 的同项数值至少{hold_relative} {n}%"),
        "delta_pp": (f"{a} 与 {b} 的 {k} 相差 {n} 个百分点",
                     f"在 {k} 上，{a} 和 {b} 的差值绝对值为 {n} 个百分点",
                     f"{k} 一项中，{a} 和 {b} 相隔 {n} 个百分点"),
    }
    return f"{_prefix(table)}{forms[spec['claim_type']][variant]}。"


def _prefix(table):
    return f"《{table['paper_title']}》{table['table_no']}（{table['dataset']}），"


def generate(tables):
    tables_by_paper = defaultdict(list)
    table_map = {table["table_id"]: table for table in tables}
    for table in tables:
        tables_by_paper[table["paper"]].append(table)
    result = []
    for split, papers in PAPER_SPLITS.items():
        for paper in papers:
            for spec in _select(paper, tables_by_paper[paper]):
                table = table_map[spec["table_id"]]
                evidence, gold = evidence_and_label(table, spec)
                base_id = f"{paper}-{_dedupe_key(spec)[:16]}"
                alternatives = ((0, "canonical"),
                                (2, "heldout_paraphrase") if split == "test" else (1, "paraphrase"))
                for idx, variant in alternatives:
                    result.append(dict(
                        spec, paper=paper, split=split, base_claim_id=base_id,
                        claim_id=f"{base_id}-v{idx}", variant=variant,
                        claim=_render(table, spec, idx),
                        source_claim=_render(table, spec, 0),
                        label_source=LABEL_SOURCE, gold=gold, gold_evidence=evidence,
                        semantic_check="independent_pattern_roundtrip",
                    ))
    return result


A = r"(?P<target>.+?)"
B = r"(?P<baseline>.+?)"
K = r"(?P<metric>.+?)"
N = r"(?P<threshold>[+-]?\d+(?:\.\d+)?)"
D = r"(?P<direction>高|低)"
U = r"(?P<unit>%| BLEU| Elo| ms)"
PARSE_PATTERNS = {
    "order": (
        rf"{A} 的 {K} {D}于 {B}",
        rf"与 {B} 相比，{A} 的 {K} 更{D}",
        rf"对照 {B}，{A} 在 {K} 上的数值更{D}",
    ),
    "absolute": (
        rf"{A} 的 {K} 为 {N}{U}",
        rf"在 {K} 上，{A} 的数值是 {N}{U}",
        rf"{K} 一项中，记录的 {A} 数值为 {N}{U}",
    ),
    "threshold_ge": (
        rf"{A} 的 {K} 比 {B} 至少{D} {N} 个百分点",
        rf"和 {B} 比，{A} 的 {K} (?P<direction>高出|低于)不少于 {N} 个百分点",
        rf"以 {B} 作参照，{A} 的 {K} (?P<direction>高出|低了)至少 {N} 个百分点",
    ),
    "relative": (
        rf"{A} 的 {K} 比 {B} 至少(?P<direction>增加|下降) {N}%",
        rf"若以 {B} 为基准，{A} 的 {K} 至少(?P<direction>上升|下降) {N}%",
        rf"以 {B} 的 {K} 作分母，{A} 的同项数值至少(?P<direction>增长|减少) {N}%",
    ),
    "delta_pp": (
        rf"{A} 与 {B} 的 {K} 相差 {N} 个百分点",
        rf"在 {K} 上，{A} 和 {B} 的差值绝对值为 {N} 个百分点",
        rf"{K} 一项中，{A} 和 {B} 相隔 {N} 个百分点",
    ),
}
POSITIVE_DIRECTIONS = {"高", "高出", "增加", "上升", "增长"}


def _database_name(text, allowed, display):
    keys = [key for key in allowed if text == key or text == display.get(key)]
    return keys[0] if len(keys) == 1 else text


def interpret(table, claim):
    """Decode the rendered sentence without using per-row gold metadata."""
    prefix = _prefix(table)
    if not claim.startswith(prefix) or not claim.endswith("。"):
        raise ValueError("语义检查：论文、表号或标点不匹配")
    body = claim[len(prefix):-1]
    for operation, patterns in PARSE_PATTERNS.items():
        for pattern in patterns:
            match = re.fullmatch(pattern, body)
            if match is None:
                continue
            parts = match.groupdict()
            a = _database_name(parts["target"], table["methods"], table["method_display"])
            b = _database_name(parts.get("baseline"), table["methods"], table["method_display"])
            k = _database_name(parts["metric"], table["metrics"], table["metric_display"])
            raw_num = parts.get("threshold")
            raw_direction = parts.get("direction")
            direction = None if raw_direction is None else ("gt" if raw_direction in POSITIVE_DIRECTIONS else "lt")
            spec = _spec(table, operation, a, b, k, Decimal(raw_num) if raw_num is not None else None, direction)
            if operation == "absolute" and parts["unit"].strip() != spec["comparison_unit"]:
                raise ValueError("语义检查：绝对数值单位错误")
            return spec
    raise ValueError(f"语义检查：无法从表述恢复数值主张：{claim}")


def validate(rows, tables):
    by_table = {table["table_id"]: table for table in tables}
    by_base = defaultdict(list)
    ids = set()
    text_ids = set()
    for row in rows:
        table = by_table[row["table_id"]]
        if row["claim_id"] in ids or row["claim"] in text_ids:
            raise ValueError(f"主张重复：{row['claim_id']}")
        ids.add(row["claim_id"])
        text_ids.add(row["claim"])
        if row["split"] != PARTITION[row["paper"]] or row["paper"] != table["paper"]:
            raise ValueError(f"论文或划分不一致：{row['claim_id']}")
        spec = interpret(table, row["claim"])
        if any(row[key] != value for key, value in spec.items()) or interpret(table, row["source_claim"]) != spec:
            raise ValueError(f"语义漂移：{row['claim_id']}")
        evidence, gold = evidence_and_label(table, spec)
        if row["gold"] != gold or row["gold_evidence"] != evidence or row["label_source"] != LABEL_SOURCE:
            raise ValueError(f"自动标签或证据不一致：{row['claim_id']}")
        by_base[row["base_claim_id"]].append(row)
    for base_id, group in by_base.items():
        if len(group) != 2 or any(len({row[key] for row in group}) != 1
                                  for key in ("source_claim", "paper", "split", "gold")):
            raise ValueError(f"基础主张未隔离或缺少配对：{base_id}")
    return by_base


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tables", type=Path, default=Path("data/tables.json"))
    parser.add_argument("--output", type=Path, default=Path("data"))
    args = parser.parse_args()
    raw = args.tables.read_bytes()
    tables = json.loads(raw)
    rows = generate(tables)
    groups = validate(rows, tables)
    args.output.mkdir(exist_ok=True, parents=True)
    (args.output / "claims.jsonl").write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    manifest = dict(seed=SEED, table_file_sha256=hashlib.sha256(raw).hexdigest(),
                    label_source=LABEL_SOURCE, paper_splits=PAPER_SPLITS, cases_per_paper=len(LABELS)*CASES_PER_LABEL*2,
                    variants_per_base=2, base_claims=len(groups), claims=len(rows),
                    rows_by_split=Counter(row["split"] for row in rows),
                    rows_by_operation=Counter(row["claim_type"] for row in rows),
                    rows_by_label=Counter(row["gold"] for row in rows),
                    missing_evidence="one unseen method with an authentic near-neighbor",
                    validation="separate pattern parser recovers roles, operation, direction, threshold, and unit for both renderings; exact table-derived evidence and automatic labels checked",
                    scope="curated numeric tables in the preceding handoff; no human review or claim of unseen pretraining papers")
    (args.output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                                               encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
