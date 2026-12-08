"""Produce paired future and holdout results using the public dispatch port."""
from decimal import Decimal
import json
from pathlib import Path
import sys
import platform

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
def offline(event, args):
    if event in {"socket.connect", "socket.sendto", "socket.getaddrinfo", "socket.gethostbyname"}:
        raise RuntimeError("offline run: " + event)
sys.addaudithook(offline)

import dispatch as d

def write(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.write("\n")

def run(out):
    raw = (ROOT / "fixtures/sales.csv").read_bytes()
    sha = d.digest(raw)
    plan = json.loads((ROOT / "fixtures/plan.json").read_bytes())
    weekly = d.compute.compute(raw, plan)
    write(out / "weekly.json", weekly)
    held = weekly["history"][-4:]
    split = weekly["history"][-5]["week"]
    for phase, cutoff in [("future", None), ("holdout", split)]:
        predictions = {}
        for engine in d.ENGINES:
            result = d.dispatch(engine, raw, sha, plan, cutoff)
            write(out / f"{phase}-{engine}.json", result)
            predictions[engine] = result
        model, base = predictions["timestral-5m"], predictions["last-observed"]
        assert model["input_sha256"] == base["input_sha256"]
        if cutoff:
            scores = {}
            for selection, field in [(model, "p50"), (base, "value")]:
                rows = selection["future"]
                assert [r["week"] for r in rows] == [r["week"] for r in held]
                errors = [abs(Decimal(p[field]) - Decimal(a["value"])) for p,a in zip(rows, held)]
                scores[selection["engine"]] = {"absolute_errors": list(map(str, errors)),
                                                "mae": str(sum(errors)/4)}
            write(out / "comparison.json", {"cutoff": cutoff, "input_sha256": model["input_sha256"],
                                           "actual": held, "scores": scores,
                                           "platform": platform.platform(), "python": platform.python_version()})

if __name__ == "__main__":
    run(Path(sys.argv[1]))
