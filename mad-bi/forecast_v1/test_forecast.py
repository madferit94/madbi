"""Standard-library checks; optional flag validates the recorded real CPU result."""
import json
import math
import unittest
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

from forecast import adapt, future_weeks, last_observed, median_mae, numbers, quantile_rows, synthetic


class ContractTest(unittest.TestCase):
    def test_shared_history_contract_never_uses_padded_view(self):
        document = synthetic()
        document["view"] = [{"week": "invalid", "value": "999999"}]
        document["counts_by_week"] = {}
        points = adapt(document)
        self.assertEqual(len(points), 80)
        self.assertEqual(sum(math.isnan(x) for x in numbers(points)), 3)
        self.assertIsNone(points[9][1])
        self.assertEqual(points[0][1], Decimal(document["history"][0]["value"]))

    def test_null_is_not_zero(self):
        document = synthetic()
        document["history"][0]["value"] = "0.00"
        series = numbers(adapt(document))
        self.assertEqual(series[0], 0.0)
        self.assertTrue(math.isnan(series[9]))

    def test_reject_short_missing_and_bad_numeric_input(self):
        for change in ("1e2", "NaN", 10, " 2 ", ".", "1000000000001"):
            with self.subTest(value=change), self.assertRaises(ValueError):
                document = synthetic()
                document["history"][0]["value"] = change
                adapt(document)
        document = synthetic()
        document["history"] = document["history"][:63]
        with self.assertRaises(ValueError):
            adapt(document)
        document = synthetic()
        for point in document["history"]:
            point["value"] = None
        with self.assertRaises(ValueError):
            adapt(document)

    def test_reject_duplicate_gap_nonmonday_and_noncanonical_iso(self):
        for date_label in ("2024-01-01", "2024-01-15", "2024-01-09", "20240108"):
            with self.subTest(date_label=date_label), self.assertRaises(ValueError):
                document = synthetic()
                document["history"][1]["week"] = date_label
                adapt(document)

    def test_future_rollover(self):
        end = adapt(synthetic())[-1][0]
        self.assertEqual(future_weeks(end), ["2025-07-14","2025-07-21","2025-07-28","2025-08-04"])

    def test_reject_crossing_nonfinite_and_invalid_horizon(self):
        end = adapt(synthetic())[-1][0]
        levels = [.01, *[i/20 for i in range(1, 20)], .99]
        good = [list(map(float, range(21))) for _ in range(4)]
        self.assertEqual(len(quantile_rows(end, levels, good)), 4)
        for bad in ([list(reversed(good[0])), *good[1:]], good[:3],
                    [[math.nan]*21, *good[1:]]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                quantile_rows(end, levels, bad)

    def test_baseline_is_past_only(self):
        points = adapt(synthetic())
        past, heldout = points[:-4], points[-4:]
        self.assertEqual(last_observed(past), [past[-1][1]]*4)
        self.assertEqual(median_mae(last_observed(past), [v for _,v in heldout]), Decimal("19.885"))

    def test_real_receipt_read_only(self):
        path = Path(__file__).resolve().parent / "evidence/synthetic-result.json"
        if not path.exists():
            self.skipTest("no recorded actual inference")
        result = json.loads(path.read_bytes())
        self.assertEqual((result["device"],result["float_precision"]), ("cpu","float32"))
        points = adapt(synthetic())
        for rows, context in ((result["future"],points),
                              (result["backtest"]["forecast"],points[:-4])):
            self.assertEqual([r["week"] for r in rows], future_weeks(context[-1][0]))
            for row in rows:
                pairs = [(Decimal(k),Decimal(v)) for k,v in row["quantiles"].items()]
                self.assertEqual(len(pairs),21)
                self.assertEqual(pairs, sorted(pairs))
                self.assertEqual([value for _,value in pairs],sorted(value for _,value in pairs))
                self.assertTrue(all(value.is_finite() for _,value in pairs))
        for key in ("model_load_ms","future_prediction_ms"):
            self.assertGreater(result[key],0)
        actual = [v for _, v in points[-4:]]
        split = result["backtest"]
        self.assertEqual(split["actual"], [str(v) for v in actual])
        self.assertEqual(Decimal(split["timestral_median_mae"]), median_mae(
            [Decimal(r["quantiles"]["0.5"]) for r in split["forecast"]], actual))
        self.assertEqual(Decimal(split["last_observed_mae"]), median_mae(last_observed(points[:-4]), actual))


if __name__ == "__main__":
    unittest.main()
