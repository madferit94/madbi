"""Read weekly-sales@1 and run the pinned local Timestral-5M checkpoint."""
import argparse
from datetime import date, timedelta
from decimal import Decimal
import json
import math
import re
from pathlib import Path
from time import perf_counter

from provenance import verify

ROOT = Path(__file__).resolve().parent
HORIZON = 4
WEEK = timedelta(days=7)
DECIMAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)")


def adapt(document):
    if not isinstance(document, dict) or document.get("format") != "weekly-sales@1":
        raise ValueError("weekly-sales@1 required")
    history = document.get("history")
    if not isinstance(history, list) or not 64 <= len(history) <= 32768:
        raise ValueError("history length must be 64–32768")
    points = []
    for row in history:
        if not isinstance(row, dict) or set(row) != {"week", "value"}:
            raise ValueError("expected exact weekly point")
        label, raw = row["week"], row["value"]
        if not isinstance(label, str):
            raise ValueError("week must be Monday ISO date")
        week = date.fromisoformat(label)
        if week.isoformat() != label or week.weekday() != 0:
            raise ValueError("week must be Monday ISO date")
        if points and week - points[-1][0] != WEEK:
            raise ValueError("history must be contiguous, unique and ascending")
        value = None
        if raw is not None:
            if not isinstance(raw, str) or len(raw) > 64 or not DECIMAL.fullmatch(raw):
                raise ValueError("value must be a decimal string or null")
            value = Decimal(raw)
            if abs(value) > Decimal("1e12") or (value and abs(value) < Decimal("1e-12")):
                raise ValueError("value outside prototype FP32 range")
        points.append((week, value))
    if sum(value is not None for _, value in points) < 32:
        raise ValueError("at least 32 observations required")
    if (date.max - points[-1][0]).days < 7 * HORIZON:
        raise ValueError("forecast dates out of range")
    return points


def future_weeks(last):
    return [(last + i * WEEK).isoformat() for i in range(1, HORIZON + 1)]


def numbers(points):
    return [math.nan if value is None else float(value) for _, value in points]


def last_observed(points):
    value = next(value for _, value in reversed(points) if value is not None)
    return [value] * HORIZON


def median_mae(predictions, actual):
    if len(predictions) != HORIZON or len(actual) != HORIZON or any(v is None for v in actual):
        raise ValueError("four observed holdout values required")
    return sum(abs(a - b) for a, b in zip(predictions, actual)) / HORIZON


def quantile_rows(last, levels, values):
    if (len(values) != HORIZON or len(levels) != 21 or
            sorted(set(levels)) != list(levels) or
            not {0.1, 0.5, 0.9}.issubset(levels) or not 0 < levels[0] < levels[-1] < 1):
        raise ValueError("invalid Timestral quantile dimensions")
    rows = []
    for week, row in zip(future_weeks(last), values):
        if (len(row) != len(levels) or not all(math.isfinite(v) for v in row) or
                any(x > y for x, y in zip(row, row[1:]))):
            raise ValueError("non-finite or crossing Timestral quantiles")
        rows.append({"week": week, "kind": "forecast", "quantiles": {
            str(q): format(Decimal(str(v)), "f") for q, v in zip(levels, row)
        }})
    return rows


def synthetic():
    origin = date(2024, 1, 1)
    points = []
    for i in range(80):
        # Integer cents: weekly trend, annual-scale piecewise drift, quarterly cycle and jitter.
        cents = 20000 + 87*i + 380*(i % 13 - 6) + 29*((i*17) % 11 - 5) + (900 if i >= 52 else 0)
        points.append({"week": (origin + i*WEEK).isoformat(),
                       "value": None if i in {9, 34, 59} else f"{Decimal(cents)/100:.2f}"})
    return {"format": "weekly-sales@1", "history": points, "view": points[-12:]}


def execute(document, backtest=False):
    points = adapt(document)
    if backtest and (len(points) < 68 or any(v is None for _, v in points[-4:])):
        raise ValueError("backtest requires 64 context weeks and four observed holdouts")
    artifacts = verify()
    import sys
    sys.path.insert(0, str(ROOT / ".local/source"))
    import numpy as np
    import torch
    from timestral import TimestralForecaster

    torch.set_num_threads(1)
    torch.manual_seed(0)
    t = perf_counter()
    engine = TimestralForecaster.from_pretrained(
        ROOT / ".local/checkpoint", device="cpu", local_files_only=True, token=False)
    model_load_ms = (perf_counter() - t) * 1000

    def predict(context):
        x = np.asarray(numbers(context), dtype=np.float32)
        t = perf_counter()
        output = engine.forecast(x, prediction_length=HORIZON)
        elapsed = (perf_counter() - t) * 1000
        if tuple(output.quantiles.shape) != (1, 1, HORIZON, 21) or output.quantiles.device.type != "cpu":
            raise ValueError("unexpected device or output shape")
        return quantile_rows(context[-1][0], output.quantile_levels,
                             output.quantiles[0,0].tolist()), elapsed

    split = None
    if backtest:
        past, held_out = points[:-4], points[-4:]
        if sum(value is not None for _, value in past) < 32:
            raise ValueError("backtest context has fewer than 32 observations")
        rows, elapsed = predict(past)
        actual = [value for _, value in held_out]
        t = perf_counter()
        baseline = last_observed(past)
        baseline_ms = (perf_counter() - t) * 1000
        split = {
            "training_weeks": len(past), "cutoff": past[-1][0].isoformat(),
            "actual": [str(v) for v in actual], "forecast": rows,
            "timestral_median_mae": str(median_mae([Decimal(r["quantiles"]["0.5"]) for r in rows], actual)),
            "last_observed": [str(v) for v in baseline],
            "last_observed_mae": str(median_mae(baseline, actual)),
            "forecast_ms": elapsed, "baseline_ms": baseline_ms,
        }
    rows, elapsed = predict(points)
    return {"format": "weekly-forecast@1", "model": "mistralai/Timestral-5M",
            "device": "cpu", "float_precision": "float32", "torch_threads": 1,
            "artifact": artifacts, "history_weeks": len(points),
            "missing_weeks": sum(v is None for _,v in points),
            "context_end": points[-1][0].isoformat(), "model_load_ms": model_load_ms,
            "future_prediction_ms": elapsed, "future": rows, "backtest": split}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--synthetic", action="store_true")
    source.add_argument("--input", type=Path)
    parser.add_argument("--backtest", action="store_true")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("output already exists")
    document = synthetic() if args.synthetic else json.loads(args.input.read_text())
    result = execute(document, args.backtest)
    with args.output.open("x") as file:
        json.dump(result, file, ensure_ascii=False, indent=2, allow_nan=False)
        file.write("\n")
