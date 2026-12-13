"""Acceptance checks for the generated benchmark."""
import copy
import json
import unittest
from collections import Counter
from pathlib import Path

from paperclaim_v3 import dataset

ROOT = Path(__file__).resolve().parents[1]


class DatasetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tables = json.loads((ROOT / "data/tables.json").read_text())
        cls.rows = dataset.generate(cls.tables)

    def test_each_paper_has_three_labels_and_two_variants_per_base(self):
        paper_labels = Counter((row["paper"], row["gold"]) for row in self.rows)
        self.assertEqual(len(paper_labels), 7 * 3)
        self.assertTrue(all(count == 12 for count in paper_labels.values()))
        self.assertTrue(all(group == 2 for group in Counter(
            row["base_claim_id"] for row in self.rows
        ).values()))
        dataset.validate(self.rows, self.tables)

    def test_validation_catches_comparison_direction_drift(self):
        broken = copy.deepcopy(self.rows)
        row = next(case for case in broken if case["claim_type"] == "order"
                   and case["variant"] == "canonical")
        polarity = {"gt": ("高于", "低于"), "lt": ("低于", "高于")}
        old, new = polarity[row["direction"]]
        row["claim"] = row["claim"].replace(old, new)
        with self.assertRaisesRegex(ValueError, "语义"):
            dataset.validate(broken, self.tables)

    def test_validation_catches_bad_label(self):
        broken = copy.deepcopy(self.rows)
        broken[0]["gold"] = "证据不足" if broken[0]["gold"] == "支持" else "支持"
        with self.assertRaisesRegex(ValueError, "标签"):
            dataset.validate(broken, self.tables)

    def test_generation_independent_of_input_order(self):
        self.assertEqual(self.rows, dataset.generate(list(reversed(self.tables))))


if __name__ == "__main__":
    unittest.main()
