import unittest

from paperclaim_v3.check import check


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.table = {
            "table_id":"t2", "table_no":"Table 2", "paper_title":"Paper", "unit":"%",
            "methods":["Alpha","Beta"], "metrics":["Score"],
            "values":{"Alpha":{"Score":60},"Beta":{"Score":50}},
        }

    def test_single_claim_uses_direction(self):
        response = check("《Paper》Table 2，和 Alpha 相比，Beta 的 Score 更低。", self.table)
        self.assertEqual(response["prediction"],"支持")
        self.assertEqual(response["evidence"]["target"],"Beta")

    def test_wrong_source_table_is_not_used(self):
        response = check("《Paper》Table 3，Alpha 的 Score 高于 Beta。", self.table)
        self.assertEqual(response["action"],"ABSTAIN")
        self.assertIsNone(response["evidence"])
