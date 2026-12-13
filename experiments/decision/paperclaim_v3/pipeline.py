"""Generate two independent field candidates and verify their table cells."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
import re
import unicodedata


@dataclass(frozen=True)
class Analysis:
    core: str
    operation: str
    direction: str | None
    threshold: Decimal | None
    methods: tuple[str, ...]
    metrics: tuple[str, ...]
    reverse_cue: bool
    expected_rows: int
    minimum: bool


def _normalize_display(text):
    return unicodedata.normalize("NFKC", str(text)).casefold().strip()


def _mentions(body, names, displays):
    spans = []
    for name in names:
        display = displays.get(name, name)
        variants = {name, display, re.sub(r"\s*\[\d+\]$", "", display)}
        for variant in variants:
            normalized = _normalize_display(variant)
            if not normalized:
                continue
            # ASCII word boundaries still permit method names adjacent to Chinese text.
            pattern = r"(?<![a-z0-9_-])" + re.escape(normalized) + r"(?![a-z0-9_])"
            spans.extend((m.start(), m.end(), name) for m in re.finditer(pattern, body))
    selected = []
    for left, right, name in sorted(spans, key=lambda x: (-(x[1]-x[0]), x[0], x[2])):
        overlaps = any(left < end and start < right for start, end, _ in selected)
        if not overlaps:
            # Keep exact identical display spans for ambiguity detection.
            selected.extend(sorted({span for span in spans if span[:2] == (left,right)}))
    return tuple(dict.fromkeys(name for _,end,name in sorted(selected)
                              if not re.match(r"-[a-z0-9]", body[end:])))


def analyze(claim, table):
    core = re.sub(r"^《[^》]+》.*?[,，]", "", unicodedata.normalize("NFKC", claim), count=1).strip(" 。")
    body = core.casefold()
    methods = _mentions(body, table["methods"], table.get("method_display", {}))
    metrics = _mentions(body, table["metrics"], table.get("metric_display", {}))
    minimum = bool(re.search(r"至少|不少于", core))
    negated = re.search(r"(?:不|未|并未|没有)\s*(?:高于|低于|更高|更低|增加|下降|超过|大于|小于|相差|等于)", core)
    if negated:
        op = "unknown"
    elif "百分点" in core:
        op = "delta_pp" if re.search(r"相差|差值绝对值|绝对差|相隔", core) else "threshold_ge"
    elif re.search(r"增加|提高|上升|增长|下降|降低|减少|下滑", core) and "%" in core:
        op = "relative"
    elif re.search(r"高于|低于|更高|更低|小于|大于|超过|不及|少于", core):
        op = "order"
    elif re.search(r"数值|为|是|报出|记录为|等于", core):
        op = "absolute"
    else:
        op = "unknown"
    direction = None
    if op in {"order","threshold_ge","relative"}:
        direction = "lt" if re.search(r"低|下降|减少|小于|不及|(?<!不)少于|下滑", core) else "gt"
    number = r"([-+]?\d+(?:\.\d+)?)"
    if op in {"threshold_ge","delta_pp","relative"}:
        raw_threshold = re.search(number + r"\s*(?:个?百分点|%)\s*[。.]?$", core)
    elif op == "absolute":
        unit = {"ms": r"(?:ms|毫秒)"}.get(table["unit"], re.escape(table["unit"]))
        raw_threshold = re.search(r"(?:为|是|报出|等于)\s*" + number
                                  + r"\s*" + unit + r"\s*[。.]?$", core, flags=re.I)
    else:
        raw_threshold = None
    threshold = Decimal(raw_threshold[1]) if raw_threshold else None
    reverse = bool(re.search(r"^(?:与|和|若以|以|相比于|对照)", core))
    return Analysis(core, op, direction, threshold, methods, metrics, reverse,
                    1 if op == "absolute" else 2, minimum)


def cheap_fields(analysis):
    return {
        "target": analysis.methods[0] if analysis.methods else None,
        "baseline": analysis.methods[1] if len(analysis.methods) == 2 and analysis.expected_rows == 2 else None,
        "metric": analysis.metrics[0] if len(analysis.metrics) == 1 else None,
    }


def menus(table):
    method_display = table.get("method_display", {})
    metric_display = table.get("metric_display", {})
    methods = {f"M{i}":method_display.get(k, k) for i,k in enumerate(table["methods"])}
    metrics = {f"K{i}":metric_display.get(k, k) for i,k in enumerate(table["metrics"])}
    return methods, metrics


def repair_fields(payload, table):
    methods = {f"M{i}":k for i,k in enumerate(table["methods"])}
    metrics = {f"K{i}":k for i,k in enumerate(table["metrics"])}
    return {key: pool.get(value) if isinstance(value := payload.get(key), str) else None
            for key, pool in (("target",methods),("baseline",methods),("metric",metrics))}


def assess(table, analysis, fields):
    result = {"prediction": "证据不足", "evidence": None}
    a, b, k = (fields.get(key) for key in ("target","baseline","metric"))
    op, x = analysis.operation, analysis.threshold
    if (op == "unknown" or len(analysis.metrics) != 1 or k not in analysis.metrics
            or len(analysis.methods) != analysis.expected_rows or a not in analysis.methods
            or (analysis.expected_rows == 2 and (b not in analysis.methods or a == b))
            or (analysis.expected_rows == 1 and b is not None)
            or (op != "order" and x is None)):
        return result
    raw_target = table["values"].get(a, {}).get(k)
    raw_base = table["values"].get(b, {}).get(k)
    if raw_target is None or (b is not None and raw_base is None):
        return result
    actual = Decimal(str(raw_target))
    baseline = Decimal(str(raw_base)) if b is not None else None
    if not actual.is_finite() or (baseline is not None and not baseline.is_finite()):
        return result
    sign = -1 if analysis.direction == "lt" else 1
    value = actual if baseline is None else sign * (actual - baseline)
    if op == "order":
        ok = value > 0
    elif op == "absolute":
        ok = actual == x
    elif op == "threshold_ge":
        if table["unit"] != "%" or not analysis.minimum:
            return result
        ok = value >= x
    elif op == "relative":
        if baseline <= 0:
            return result
        numerator = value * 100
        limit = x * baseline
        ok = numerator > 0 and (numerator >= limit if analysis.minimum else numerator == limit)
        value = numerator / baseline
    else:
        if table["unit"] != "%":
            return result
        value = abs(value)
        ok = value == x
    return {"prediction": "支持" if ok else "不支持",
            "evidence": {"table_id": table["table_id"], "target": a, "baseline": b, "metric": k,
                         "target_value":str(actual), "baseline_value":str(baseline) if baseline is not None else None,
                         "value":str(value), "threshold":str(x) if x is not None else None,
                         "operation":op, "direction":analysis.direction}}


def features(analysis, candidate):
    return {
        "reverse_cue": float(analysis.reverse_cue),
        "unsigned_difference": float(analysis.operation == "delta_pp"),
        "absolute": float(analysis.operation == "absolute"),
        "relative": float(analysis.operation == "relative"),
        "order": float(analysis.operation == "order"),
        "threshold": float(analysis.operation == "threshold_ge"),
        "direction_lower": float(analysis.direction == "lt"),
        "proposed_support": float(candidate["prediction"] == "支持"),
    }


def can_repair(analysis):
    return (analysis.operation != "unknown" and len(analysis.metrics) == 1
            and len(analysis.methods) == analysis.expected_rows
            and (analysis.operation == "order" or analysis.threshold is not None))


def direction_fields(analysis, fields):
    """Apply explicit reference-first wording to the draft's grounded methods."""
    if analysis.reverse_cue and analysis.operation in {"order","relative","threshold_ge"}:
        return {**fields,"target":fields["baseline"],"baseline":fields["target"]}
    return fields
