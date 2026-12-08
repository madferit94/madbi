"""Verify pinned public artifacts. No network and no model deserialization."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
EVIDENCE = ROOT / "evidence"
LOCAL = ROOT / ".local"
COMMIT = "a534bdbd244d64f3d9d743f46c7bf6fc330ed4ff"
TREE = "dcd542c89dce5bd6d97147eb12408b3407a89843"
REVISION = "bdd20cfc15a3fea0e4cb5ccef37f8d3ca7aa335f"
WEIGHT_SHA = "7ace108c4987e7f2a99a75a445240019d1d31c2117139d1bd05ffdfd25aca738"
CONFIG_BLOB = "a33b0f8c10d759d9b16066eeed2bd8f1601baea1"
LICENSE_BLOB = "84f5934373961902a63503ab5563636a2d9e2c05"


def read_json(name):
    return json.loads((EVIDENCE / name).read_bytes())


def blob(data):
    return hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def members():
    commit = read_json("github-commit.json")
    tree = read_json("github-tree.json")
    if commit["sha"] != COMMIT or commit["commit"]["tree"]["sha"] != TREE or tree["sha"] != TREE or tree["truncated"]:
        raise ValueError("Git metadata does not match pin")
    return {"LICENSE": next(e["sha"] for e in tree["tree"] if e["path"] == "LICENSE"),
            **{e["path"]: e["sha"] for e in tree["tree"]
               if e["path"].startswith("src/timestral/") and e["path"].endswith(".py")
               and e["type"] == "blob" and e["mode"] == "100644"}}


def prepare_source():
    checked = {}
    with ZipFile(LOCAL / "upstream.zip") as archive:
        for path, expected in members().items():
            raw = archive.read(f"timestral-{COMMIT}/{path}")
            if blob(raw) != expected:
                raise ValueError("source Git blob mismatch: " + path)
            target = EVIDENCE / "CODE-LICENSE.txt" if path == "LICENSE" else LOCAL / "source" / path.removeprefix("src/")
            checked[target] = raw
    for target, raw in checked.items():
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as file:
            file.write(raw)


def verify():
    if read_json("hf-model.json")["sha"] != REVISION:
        raise ValueError("model revision mismatch")
    hf = {entry["path"]: entry for entry in read_json("hf-pinned-tree.json")}
    config = (LOCAL / "checkpoint/config.json").read_bytes()
    license_bytes = (EVIDENCE / "WEIGHTS-LICENSE.txt").read_bytes()
    weights = (LOCAL / "checkpoint/model.safetensors").read_bytes()
    if (
        digest(weights) != WEIGHT_SHA or hf["model.safetensors"]["lfs"]["oid"] != WEIGHT_SHA
        or len(weights) != hf["model.safetensors"]["lfs"]["size"] or len(weights) != 20843960
        or blob(config) != CONFIG_BLOB or hf["config.json"]["oid"] != CONFIG_BLOB
        or blob(license_bytes) != LICENSE_BLOB or hf["LICENSE"]["oid"] != LICENSE_BLOB
    ):
        raise ValueError("pinned checkpoint or license mismatch")
    verified = {}
    expected_members = members()
    source_dir = LOCAL / "source"
    if {str(p.relative_to(source_dir)) for p in source_dir.rglob("*.py")} != {
        name.removeprefix("src/") for name in expected_members if name != "LICENSE"
    }:
        raise ValueError("unexpected source file")
    for name, expected in expected_members.items():
        path = EVIDENCE / "CODE-LICENSE.txt" if name == "LICENSE" else source_dir / name.removeprefix("src/")
        raw = path.read_bytes()
        if blob(raw) != expected:
            raise ValueError("source Git blob mismatch: " + name)
        verified[name] = digest(raw)
    return {"checkpoint_revision": REVISION, "source_commit": COMMIT,
            "checkpoint_sha256": WEIGHT_SHA, "config_sha256": digest(config),
            "weights_license_sha256": digest(license_bytes),
            "source_sha256": verified}


if __name__ == "__main__":
    prepare_source()
    print(json.dumps(verify(), indent=2))
