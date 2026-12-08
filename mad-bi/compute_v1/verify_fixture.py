"""Check the delivered CLI output against the synthetic fixture design."""
from datetime import date, timedelta
import json
from pathlib import Path
import hashlib

HERE = Path(__file__).resolve().parent


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    path = HERE / "evidence/weekly.json"
    actual = json.loads(path.read_bytes())
    expected = []
    counts = {}
    for i in range(80):
        week = (date(2025, 1, 6) + timedelta(weeks=i)).isoformat()
        value = {73: None, 75: None, 76: "0.00"}.get(i, f"{100+i}.07")
        rows, observed = {73:(0,0), 75:(1,0), 76:(1,1)}.get(i,(2,2))
        expected.append({"week":week, "value":value})
        counts[week] = {"rows":rows, "observed":observed}
    oracle = {"format":"weekly-sales@1", "anchor_date":"2026-07-16",
              "undated_rows":1, "history":expected, "view":expected[-12:],
              "counts_by_week":counts}
    checks = {key: actual.get(key) == value for key,value in oracle.items()}
    if set(actual) != set(oracle) or not all(checks.values()):
        raise ValueError(f"합성 기대값 불일치 {checks}")
    print(json.dumps({"expected":oracle, "actual_file":"evidence/weekly.json",
                      "actual_sha256":sha(path), "matches":checks,
                      "fixture_sha256":sha(HERE/"fixtures/sales_80w.csv"),
                      "plan_sha256":sha(HERE.parent/"evidence/weekly_plan.json")},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
