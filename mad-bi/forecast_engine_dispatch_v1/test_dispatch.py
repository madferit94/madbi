import csv
from datetime import date, timedelta
from decimal import Decimal
import hashlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import dispatch as d

RAW = (ROOT / "fixtures/sales.csv").read_bytes()
PLAN = json.loads((ROOT / "fixtures/plan.json").read_bytes())
SHA = hashlib.sha256(RAW).hexdigest()
def saved(name):
    return json.loads((ROOT / "evidence" / (name + ".json")).read_bytes())


class DispatchTest(unittest.TestCase):
    def test_snapshot_mismatch_and_unknown_engine_stop_before_aggregation(self):
        with patch.object(d.compute, "compute", side_effect=AssertionError):
            for engine, sha, reason in [("timestral-5m", "0"*64, "snapshot_mismatch"),
                                       ("unregistered", SHA, "unregistered_engine")]:
                with self.assertRaisesRegex(ValueError, reason):
                    d.dispatch(engine, RAW, sha, PLAN)

    def test_unavailable_without_fallback(self):
        with patch.object(d, "FROZEN", ROOT / "absent-checkpoint-bundle"):
            with self.assertRaisesRegex(ValueError, "timestral_unavailable"):
                d.dispatch("timestral-5m", RAW, SHA, PLAN)
            self.assertEqual(d.dispatch("last-observed", RAW, SHA, PLAN)["kind"], "baseline")

    def test_all_weekly_sums_from_source(self):
        by_week = {}
        rows = list(csv.DictReader(io.StringIO(RAW.decode())))
        self.assertEqual(len(rows), 146)
        for row in rows:
            day = date.fromisoformat(row["거래일"])
            week = (day - timedelta(days=day.weekday())).isoformat()
            by_week.setdefault(week, []).append(row["매출"])
        weekly = saved("weekly")
        self.assertEqual(len(weekly["history"]), 74)
        for i, point in enumerate(weekly["history"]):
            week = (date(2025, 1, 6) + timedelta(weeks=i)).isoformat()
            values = by_week.get(week, [])
            obs = [Decimal(n) for n in values if n]
            self.assertEqual(point, {"week": week, "value": str(sum(obs)) if obs else None})
            self.assertEqual(weekly["counts_by_week"][week], {"rows": len(values), "observed": len(obs)})
        self.assertEqual(sum(p["value"] == "0" for p in weekly["history"]), 1)
        self.assertEqual(sum(p["value"] is None for p in weekly["history"]), 3)

    def test_engine_port_excludes_holdout_and_row_metadata(self):
        actual = saved("weekly")["history"]
        with patch.dict(d.ENGINES, {"capture": lambda doc: {"received": doc}}):
            res = d.dispatch("capture", RAW, SHA, PLAN, actual[-5]["week"])
        self.assertEqual(res["received"], {"format": "weekly-sales@1", "history": actual[:-4]})
        with self.assertRaisesRegex(ValueError, "cutoff_not_in_history"):
            d.dispatch("last-observed", RAW, SHA, PLAN, "2026-05-05")

    def test_result_contract_and_port_digests(self):
        history = saved("weekly")["history"]
        for phase, context in [("future", history), ("holdout", history[:-4])]:
            payload = {"format": "weekly-sales@1", "history": context}
            wire = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
            last = date.fromisoformat(context[-1]["week"])
            expected_dates = [(last + timedelta(weeks=i)).isoformat() for i in range(1,5)]
            for name in ["timestral-5m", "last-observed"]:
                result = saved(phase + "-" + name)
                self.assertEqual(result["format"], "weekly-engine-result@1")
                self.assertEqual(result["engine"], name)
                self.assertEqual(result["snapshot_sha256"], SHA)
                self.assertEqual(result["input_sha256"], hashlib.sha256(wire).hexdigest())
                self.assertEqual([p["week"] for p in result["future"]], expected_dates)
                if name == "timestral-5m":
                    self.assertEqual(result["device"], "cpu")
                    self.assertEqual(result["checkpoint_sha256"],
                                     "7ace108c4987e7f2a99a75a445240019d1d31c2117139d1bd05ffdfd25aca738")
                    for row in result["future"]:
                        qs = [Decimal(row[k]) for k in ("p10","p50","p90")]
                        self.assertTrue(all(q.is_finite() for q in qs))
                        self.assertEqual(qs, sorted(qs))
                else:
                    last_observed = next(p["value"] for p in reversed(context) if p["value"] is not None)
                    self.assertEqual(result["future"], [{"week": w, "value": last_observed} for w in expected_dates])

    def test_paired_holdout_errors(self):
        actual = saved("weekly")["history"][-4:]
        comparison = saved("comparison")
        self.assertEqual(comparison["actual"], actual)
        for engine, field in [("timestral-5m", "p50"), ("last-observed","value")]:
            rows = saved("holdout-" + engine)["future"]
            predicted = {r["week"]: Decimal(r[field]) for r in rows}
            errors = [abs(predicted[p["week"]] - Decimal(p["value"])) for p in actual]
            self.assertEqual([str(e) for e in errors], comparison["scores"][engine]["absolute_errors"])
            self.assertEqual(sum(errors)/4, Decimal(comparison["scores"][engine]["mae"]))


if __name__ == "__main__":
    unittest.main()
