"""Run the configured offline Timestral package on one weekly series from stdin."""
import json
import os
from pathlib import Path
import sys

os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")


def offline(event, _args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("offline engine")


sys.addaudithook(offline)
sys.path.insert(0, str(Path(sys.argv[1]) / "forecast_engine_dispatch_v1"))
from dispatch import timestral

print(json.dumps(timestral(json.load(sys.stdin)), allow_nan=False))
