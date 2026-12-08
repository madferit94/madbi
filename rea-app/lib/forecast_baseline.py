"""Local univariate baseline. Input and output timestamps are Unix milliseconds."""
from fractions import Fraction
from math import isfinite

MAX_SAFE_INTEGER = 2**53 - 1


def _predict(context, horizon):
    # Validation guarantees a nonempty context with no missing values.
    level = context[-1][1]
    return [level] * horizon


def forecast_baseline(points, horizon):
    """Evaluate a final contiguous holdout, then forecast from all observations."""
    if type(points) is not list or type(horizon) is not int or not 1 <= horizon < len(points):
        raise ValueError("require a positive integer horizon smaller than the history")

    series = []
    interval = None
    for point in points:
        if type(point) is not dict or set(point) != {"timestamp", "value"}:
            raise ValueError("expected one timestamp and one numeric value")
        stamp, value = point["timestamp"], point["value"]
        if type(stamp) is not int or abs(stamp) > MAX_SAFE_INTEGER:
            raise ValueError("expected a safe integer timestamp in milliseconds")
        if type(value) not in (int, float) or (type(value) is int and abs(value) > MAX_SAFE_INTEGER) or not isfinite(value):
            raise ValueError("expected a finite number, with integers in the safe range")
        if series:
            gap = stamp - series[-1][0]
            if gap <= 0 or (interval is not None and gap != interval):
                raise ValueError("timestamps must increase at a fixed interval")
            interval = gap
        series.append((stamp, value))

    last = series[-1][0]
    if last + horizon * interval > MAX_SAFE_INTEGER:
        raise ValueError("forecast timestamp outside safe integer range")

    past, held = series[:-horizon], series[-horizon:]
    historical = _predict(past, horizon)
    errors = (abs(Fraction(actual) - Fraction(predicted))
              for (_, actual), predicted in zip(held, historical))
    try:
        mae = float(sum(errors) / horizon)
    except OverflowError as exc:
        raise ValueError("MAE outside finite output range") from exc

    return {
        "kind": "baseline", "method": "last_observed", "horizon": horizon,
        "future": [{"timestamp": last + i * interval, "value": value}
                   for i, value in enumerate(_predict(series, horizon), start=1)],
        "holdout": {"cutoff": past[-1][0], "count": horizon,
                    "predictions": historical, "mae": mae},
    }
