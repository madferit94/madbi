"""Local engine selection for a verified CSV snapshot and an approved weekly plan."""
import argparse
import csv
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import sys

MAD = Path(__file__).resolve().parent.parent
FROZEN = MAD / "forecast_v1"
FORECAST_MANIFEST = "bbe19c7ecb24ef8571f0c3776da33fcf3cbf79b2912a482fd5a0c22128ac08e4"
sys.path.insert(0, str(MAD))
from compute_v1 import compute


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(document):
    return json.dumps(document, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


def baseline(document):
    history = document["history"]
    value = next((p["value"] for p in reversed(history) if p["value"] is not None), None)
    if value is None:
        raise ValueError("no_observed_week")
    last = date.fromisoformat(history[-1]["week"])
    return {"kind": "baseline", "source": "last observed weekly sum", "future": [
        {"week": (last + timedelta(weeks=i)).isoformat(), "value": value} for i in range(1, 5)
    ]}


def timestral(document):
    try:
        raw = (FROZEN / "manifest.json").read_bytes()
        if digest(raw) != FORECAST_MANIFEST:
            raise ValueError("forecast_manifest_mismatch")
        hashes = json.loads(raw)["sha256"]
        for name in ("forecast.py", "provenance.py"):
            if digest((FROZEN / name).read_bytes()) != hashes[name]:
                raise ValueError("forecast_code_mismatch")
        if str(FROZEN) not in sys.path:
            sys.path.insert(0, str(FROZEN))
        import forecast
        result = forecast.execute(document)
    except (ImportError, FileNotFoundError, OSError) as exc:
        raise ValueError(f"timestral_unavailable: {exc}") from exc
    artifact = result["artifact"]
    return {"kind": "model", "source": result["model"], "device": result["device"],
            "precision": result["float_precision"], "revision": artifact["checkpoint_revision"],
            "checkpoint_sha256": artifact["checkpoint_sha256"], "source_commit": artifact["source_commit"],
            "future": [{"week": row["week"], "p10": row["quantiles"]["0.1"],
                        "p50": row["quantiles"]["0.5"], "p90": row["quantiles"]["0.9"]}
                       for row in result["future"]]}


ENGINES = {"timestral-5m": timestral, "last-observed": baseline}


def dispatch(engine, raw, expected_snapshot_sha256, plan, through_week=None):
    if engine not in ENGINES:
        raise ValueError("unregistered_engine")
    if type(raw) is not bytes or digest(raw) != expected_snapshot_sha256:
        raise ValueError("snapshot_mismatch")
    weekly = compute.compute(raw, plan)
    history = weekly["history"]
    if through_week is not None:
        if through_week not in {row["week"] for row in history}:
            raise ValueError("cutoff_not_in_history")
        history = [row for row in history if row["week"] <= through_week]
    document = {"format": weekly["format"], "history": history}
    input_sha = digest(canonical(document))
    selected = ENGINES[engine](document)
    return {"format": "weekly-engine-result@1", "engine": engine,
            "snapshot_sha256": expected_snapshot_sha256, "plan_sha256": digest(canonical(plan)),
            "input_sha256": input_sha, "cutoff": history[-1]["week"], "weeks": len(history),
            "missing": sum(row["value"] is None for row in history), **selected}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("engine", choices=ENGINES)
    parser.add_argument("csv", type=Path)
    parser.add_argument("expected_sha256")
    parser.add_argument("plan", type=Path)
    parser.add_argument("--through-week")
    args = parser.parse_args()
    try:
        raw = compute.bounded_read(args.csv, compute.MAX_BYTES)
        plan = json.loads(compute.bounded_read(args.plan, 16384), object_pairs_hook=compute.unique_keys)
        result = dispatch(args.engine, raw, args.expected_sha256, plan, args.through_week)
    except (ValueError, OSError, csv.Error, OverflowError) as exc:
        parser.exit(2, f"forecast rejected · {exc}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
