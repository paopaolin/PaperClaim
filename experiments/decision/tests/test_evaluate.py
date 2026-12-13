import unittest

from paperclaim_v3.evaluate import evidence_correct, paper_split


class EvaluationTests(unittest.TestCase):
    def test_unsigned_evidence_can_swap_rows_but_not_their_values(self):
        case = {
            "gold":"支持", "table_id":"t", "metric":"K", "claim_type":"delta_pp",
            "direction":None, "target":"Alpha", "baseline":"Beta", "threshold":"10",
            "gold_evidence":{"target_value":"60", "baseline_value":"50"},
        }
        evidence = {
            "table_id":"t", "metric":"K", "operation":"delta_pp", "direction":None,
            "threshold":"10.0", "target":"Beta", "baseline":"Alpha",
            "target_value":"50", "baseline_value":"60",
        }
        self.assertTrue(evidence_correct(case, {"evidence":evidence}))
        evidence["target_value"] = "55"
        self.assertFalse(evidence_correct(case, {"evidence":evidence}))

    def test_paper_cannot_cross_splits(self):
        rows = [
            {"paper":"shared","base_claim_id":"first","split":"train"},
            {"paper":"shared","base_claim_id":"second","split":"test"},
        ]
        with self.assertRaisesRegex(ValueError,"crosses splits"):
            paper_split(rows)
