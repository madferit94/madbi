"""Compare supplied point forecasts to the product baseline on its final split."""
from fractions import Fraction

from forecast_baseline import forecast_baseline


def compare_holdout(points, horizon, cutoff, predictions):
    baseline = forecast_baseline(points, horizon)["holdout"]
    if cutoff != baseline["cutoff"]:
        raise ValueError("forecast origin differs from baseline")
    actual = points[-horizon:]
    if [p["timestamp"] for p in predictions] != [p["timestamp"] for p in actual]:
        raise ValueError("forecast timestamps differ from holdout")
    errors = [abs(Fraction(p["value"]) - Fraction(a["value"]))
              for p, a in zip(predictions, actual)]
    return {"cutoff": cutoff, "count": horizon, "actual": actual,
            "candidate_predictions": predictions, "candidate_mae": float(sum(errors) / horizon),
            "baseline_predictions": baseline["predictions"], "baseline_mae": baseline["mae"]}
