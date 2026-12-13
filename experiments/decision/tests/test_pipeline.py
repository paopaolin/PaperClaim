import unittest

from paperclaim_v3.pipeline import analyze, assess, cheap_fields, repair_fields


class PipelineTests(unittest.TestCase):
    table = {
        "table_id": "t",
        "unit": "%",
        "methods": ["Alpha", "Alpha Ensemble", "Beta"],
        "metrics": ["Accuracy", "Auxiliary"],
        "values": {
            "Alpha": {"Accuracy": 60, "Auxiliary": 50},
            "Alpha Ensemble": {"Accuracy": 90, "Auxiliary": 1},
            "Beta": {"Accuracy": 50, "Auxiliary": 40},
        },
    }

    def test_larger_name_is_one_mention(self):
        analysis = analyze("Alpha Ensemble 的 Accuracy 高于 Beta。", self.table)
        self.assertEqual(analysis.methods, ("Alpha Ensemble", "Beta"))
        result = assess(self.table, analysis, cheap_fields(analysis))
        self.assertEqual(result["prediction"], "支持")

    def test_model_repair_cannot_invent_absent_evidence(self):
        analysis = analyze("Alpha 的 Accuracy 高于 Unknown。", self.table)
        answer = repair_fields({"target":"M0", "baseline":"M2", "metric":"K0"}, self.table)
        result = assess(self.table, analysis, answer)
        self.assertEqual(result["prediction"], "证据不足")
        self.assertIsNone(result["evidence"])

    def test_relative_uses_baseline(self):
        analysis = analyze("Alpha 的 Accuracy 比 Beta 至少增加 20%。", self.table)
        result = assess(self.table, analysis, cheap_fields(analysis))
        self.assertEqual(result["prediction"], "支持")
        self.assertEqual(result["evidence"]["value"], "20")

    def test_swap_has_different_result_when_repaired(self):
        analysis = analyze("与 Alpha 相比，Beta 的 Accuracy 更高。", self.table)
        cheap = assess(self.table, analysis, cheap_fields(analysis))
        repair = assess(self.table, analysis, repair_fields({"target":"M2","baseline":"M0","metric":"K0"}, self.table))
        self.assertEqual((cheap["prediction"], repair["prediction"]), ("支持","不支持"))

    def test_claim_modality_and_units(self):
        cases = (
            ("Alpha 的 Accuracy 比 Beta 增加 10%。", "不支持"),
            ("Alpha 的 Accuracy 为 60 ms。", "证据不足"),
            ("Alpha 的 Accuracy 不高于 Beta。", "证据不足"),
        )
        for claim, expected in cases:
            with self.subTest(claim=claim):
                analysis = analyze(claim, self.table)
                result = assess(self.table, analysis, cheap_fields(analysis))
                self.assertEqual(result["prediction"], expected)

    def test_long_alias_with_unknown_suffix_blocks_shorter_match(self):
        analysis = analyze("Alpha Ensemble-XL 的 Accuracy 高于 Beta。", self.table)
        self.assertEqual(analysis.methods, ("Beta",))
        self.assertEqual(assess(self.table,analysis,cheap_fields(analysis))["prediction"],"证据不足")
