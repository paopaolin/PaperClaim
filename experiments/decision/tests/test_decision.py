import json
import unittest

from paperclaim_v3.decision import Policy, ThresholdRow, choose_rule


class DecisionTests(unittest.TestCase):
    def setUp(self):
        self.policy = Policy.fit([
            ({"agreement": 0, "noise": 3}, False),
            ({"agreement": 1, "noise": 3}, True),
            ({"agreement": 2, "noise": 3}, True),
            ({"agreement": -1, "noise": 3}, False),
        ])

    def test_policy_learns_and_round_trips(self):
        negative = self.policy.probability({"noise": 3, "agreement": 0})
        positive = self.policy.probability({"noise": 3, "agreement": 1})
        self.assertLess(negative, .5)
        self.assertGreater(positive, .5)
        restored = Policy.from_dict(json.loads(json.dumps(self.policy.to_dict())))
        self.assertEqual(restored, self.policy)
        self.assertEqual(restored.probability({"agreement": 1, "noise": 3}), positive)

    def test_guard_blocks_unsafe_accept(self):
        strong = {"agreement": 2, "noise": 3}
        self.assertEqual(self.policy.choose(strong, can_accept=True, can_repair=True), "ACCEPT")
        self.assertEqual(self.policy.choose(strong, can_accept=False, can_repair=True), "REPAIR")
        self.assertEqual(self.policy.choose(strong, can_accept=False, can_repair=False), "ABSTAIN")
        self.assertEqual(choose_rule(can_accept=True, can_repair=False), "ACCEPT")
        self.assertEqual(choose_rule(can_accept=False, can_repair=True), "REPAIR")
        self.assertEqual(choose_rule(can_accept=False, can_repair=False), "ABSTAIN")

    def test_calibration_uses_development_outcomes(self):
        rows = [
            ThresholdRow(.30, True, True, False, True),
            ThresholdRow(.80, True, True, False, True),
            ThresholdRow(.90, True, True, True, True),
            ThresholdRow(.93, True, False, True, False),
            ThresholdRow(.99, False, True, False, True),
        ]
        calibrated = self.policy.calibrate(rows)
        self.assertEqual(calibrated.threshold, .90)
        self.assertEqual(self.policy.threshold, .50)

    def test_calibration_can_abstain_for_all_candidates(self):
        calibrated = self.policy.calibrate([ThresholdRow(.99, True, False, False, False)])
        self.assertEqual(calibrated.threshold, 1)
        self.assertEqual(calibrated.choose({"agreement": 100, "noise": 3},
                                           can_accept=True, can_repair=False), "ABSTAIN")

    def test_invalid_input_is_rejected(self):
        with self.assertRaises(ValueError):
            Policy.fit([({"x": 1}, True), ({"y": 1}, False)])
        with self.assertRaises(ValueError):
            self.policy.probability({"agreement": float("nan"), "noise": 3})


if __name__ == "__main__":
    unittest.main()
