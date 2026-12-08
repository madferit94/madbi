from datetime import date, timedelta
import json
from pathlib import Path
import unittest

from compute import compute

HERE = Path(__file__).resolve().parent
PLAN = json.loads((HERE.parent / "evidence/weekly_plan.json").read_text())


class WeeklyTests(unittest.TestCase):
    def small(self, body):
        return compute(("거래일,매출\n" + body).encode(), PLAN)

    def test_history_and_view_exact(self):
        r = compute((HERE/"fixtures/sales_80w.csv").read_bytes(), PLAN)
        first = date(2025,1,6)
        expected = []
        for i in range(80):
            amount = {73: None, 75: None, 76: "0.00"}.get(i, f"{100+i}.07")
            expected.append({"week":(first+timedelta(weeks=i)).isoformat(), "value":amount})
        self.assertEqual(r["history"],expected)
        self.assertEqual(r["view"],expected[-12:])
        self.assertEqual(r["anchor_date"],"2026-07-16")
        self.assertEqual(r["undated_rows"],1)
        self.assertEqual([r["counts_by_week"][expected[i]["week"]] for i in (73,75,76)],
                         [{"rows":0,"observed":0},{"rows":1,"observed":0},{"rows":1,"observed":1}])

    def test_decimal_beyond_default_precision(self):
        r=self.small("2024-12-30,1000000000000000000000000000000.001\n2025-01-05,-1000000000000000000000000000000\n2025-01-06,0\n")
        self.assertEqual([p["value"] for p in r["history"]],["0.001","0"])

    def test_anchor_missing_and_short_history(self):
        r=self.small("2025-01-05,0.1\n2025-01-05,-0.1\n2025-01-05,\n2025-01-06,\n")
        self.assertEqual(r["anchor_date"],"2025-01-06")
        self.assertEqual(len(r["view"]),12)
        self.assertEqual([p["value"] for p in r["view"]],[None]*10+["0.0",None])
        self.assertEqual(r["counts_by_week"]["2024-12-30"],{"rows":3,"observed":2})

    def test_bom_quoted(self):
        r=compute('\ufeff 거래일 ,매출,메모\r\n2026-01-01,2.50,"a,\nb"'.encode(),PLAN)
        self.assertEqual(r["history"],[{"week":"2025-12-29","value":"2.50"}])

    def test_reject_bad_inputs(self):
        for text in ["거래일,매출\n2026-01-01,5\nX,2","거래일,매출\n,4","거래일,매출\n2026-01-01,","거래일,매출\n2026-01-01,6,1","거래일,매출\n0001-01-01,3","거래일,매출\n1000-01-01,3\n9999-12-31,4"]:
            with self.subTest(text=text),self.assertRaises(ValueError):compute(text.encode(),PLAN)

    def test_reject_plan(self):
        data=(HERE/"fixtures/sales_80w.csv").read_bytes()
        for patch in ({"period":dict(PLAN["period"],weeks=6)},{"y":dict(PLAN["y"],aggregate="mean")},{"x":dict(PLAN["x"],field="다른날짜")},{"command":"run"}):
            with self.subTest(patch=patch),self.assertRaises(ValueError): compute(data,dict(PLAN,**patch))
