"""Learn a small, serializable policy for trusting a grounded draft verdict."""
from __future__ import annotations

from dataclasses import dataclass, replace
from math import exp, fsum, isfinite, log, sqrt
from typing import Mapping, Sequence


def _sigmoid(value: float) -> float:
    if value >= 0:
        return 1 / (1 + exp(-value))
    exponential = exp(value)
    return exponential / (1 + exponential)


def _values(features: Mapping[str, float], names: Sequence[str]) -> tuple[float, ...]:
    try:
        values = tuple(float(features[name]) for name in names)
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ValueError("Decision features must include finite values for all model columns") from exc
    if not all(isfinite(value) for value in values):
        raise ValueError("Decision features must be finite")
    return values


def choose_rule(*, can_accept: bool, can_repair: bool) -> str:
    """Use a fixed routing check and preserve evidence guards."""
    if can_accept:
        return "ACCEPT"
    return "REPAIR" if can_repair else "ABSTAIN"


@dataclass(frozen=True)
class ThresholdRow:
    probability: float
    can_accept: bool
    can_repair: bool
    accept_correct: bool
    fallback_correct: bool


@dataclass(frozen=True)
class Policy:
    feature_names: tuple[str, ...]
    means: tuple[float, ...]
    scales: tuple[float, ...]
    coefficients: tuple[float, ...]
    intercept: float
    threshold: float = .5

    @classmethod
    def fit(cls, examples: Sequence[tuple[Mapping[str, float], bool]]) -> Policy:
        """Fit L2-regularized logistic regression on the training split."""
        if not examples or not examples[0][0]:
            raise ValueError("Decision policy training requires examples and feature columns")
        names = tuple(sorted(examples[0][0]))
        if any(set(features) != set(names) for features, _ in examples):
            raise ValueError("Decision training examples must share the same feature columns")

        observations = [_values(features, names) for features, _ in examples]
        labels = [int(correct) for _, correct in examples]
        count = len(observations)
        means = tuple(fsum(col) / count for col in zip(*observations))
        scales = tuple(
            sqrt(fsum((value - mean) ** 2 for value in col) / count) or 1.0
            for mean, col in zip(means, zip(*observations))
        )
        standardized = [
            tuple((value - mean) / scale for value, mean, scale in zip(row, means, scales))
            for row in observations
        ]
        positives = sum(labels)
        intercept = log((positives + .5) / (count - positives + .5))
        coefficients = [0.0] * len(names)
        # Standardization bounds the Hessian's spectral norm by its trace.
        step = 1.0 / (0.25 * (len(names) + 1) + 0.01)
        for _ in range(350):
            errors = [
                _sigmoid(intercept + fsum(weight * x for weight, x in zip(coefficients, row))) - label
                for row, label in zip(standardized, labels)
            ]
            intercept -= step * fsum(errors) / count
            coefficients = [
                weight - step * (fsum(error * value for error, value in zip(errors, col)) / count
                                 + .01 * weight)
                for weight, col in zip(coefficients, zip(*standardized))
            ]
        return cls(names, means, scales, tuple(coefficients), intercept)

    def probability(self, features: Mapping[str, float]) -> float:
        values = _values(features, self.feature_names)
        logit = self.intercept + fsum(
            weight * ((value - mean) / scale)
            for weight, value, mean, scale in zip(self.coefficients, values, self.means, self.scales)
        )
        return _sigmoid(logit)

    def choose(self, features: Mapping[str, float], *, can_accept: bool, can_repair: bool) -> str:
        accept = can_accept and self.threshold < 1 and self.probability(features) >= self.threshold
        return choose_rule(can_accept=accept, can_repair=can_repair)

    def calibrate(self, rows: Sequence[ThresholdRow], *,
                  false_accept_cost: float = 2.0, repair_cost: float = .05) -> Policy:
        """Choose a threshold using only caller-supplied development outcomes.

        A correct verdict plus evidence is worth one point. An incorrect accepted
        draft incurs the false-accept cost, regardless of its verdict label.
        A repair call incurs the repair cost. Ties favor fewer incorrect accepts,
        fewer repair calls, and a higher confidence threshold, in that order.
        """
        if not rows:
            raise ValueError("Threshold calibration requires a development split")
        if not all(isfinite(x) and x >= 0 for x in (false_accept_cost, repair_cost)):
            raise ValueError("Calibration costs must be finite and nonnegative")
        if not all(0 <= row.probability <= 1 for row in rows):
            raise ValueError("Calibration probabilities must be in [0, 1]")
        candidates = {0.0, .5, 1.0, *(row.probability for row in rows if row.can_accept)}

        def score(threshold: float) -> tuple[float, int, int, float]:
            correct = incorrect_accepts = repairs = 0
            for row in rows:
                if row.can_accept and threshold < 1 and row.probability >= threshold:
                    correct += int(row.accept_correct)
                    incorrect_accepts += int(not row.accept_correct)
                else:
                    correct += int(row.fallback_correct)
                    repairs += int(row.can_repair)
            utility = correct - false_accept_cost * incorrect_accepts - repair_cost * repairs
            return utility, -incorrect_accepts, -repairs, threshold

        return replace(self, threshold=max(candidates, key=score))

    def to_dict(self) -> dict:
        return {
            "version": 1,
            "feature_names": list(self.feature_names),
            "means": list(self.means),
            "scales": list(self.scales),
            "coefficients": list(self.coefficients),
            "intercept": self.intercept,
            "threshold": self.threshold,
        }

    @classmethod
    def from_dict(cls, data: Mapping) -> Policy:
        if data.get("version") != 1:
            raise ValueError("Unsupported decision model version")
        model = cls(tuple(data["feature_names"]), tuple(map(float, data["means"])),
                    tuple(map(float, data["scales"])), tuple(map(float, data["coefficients"])),
                    float(data["intercept"]), float(data["threshold"]))
        width = len(model.feature_names)
        if (not width or len(set(model.feature_names)) != width
                or any(len(values) != width for values in (model.means, model.scales, model.coefficients))
                or any(not isfinite(value) for value in (*model.means, *model.scales,
                                                          *model.coefficients, model.intercept))
                or any(scale <= 0 for scale in model.scales)
                or not 0 <= model.threshold <= 1):
            raise ValueError("Invalid decision model parameters")
        return model
