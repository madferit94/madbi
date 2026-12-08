"""Version 1 local workbook. Caller explicitly supplies data to include."""
from datetime import date
from decimal import Decimal, localcontext, ROUND_HALF_EVEN
from hashlib import sha256
import json
import re

FORMAT = "madbi-workbook"
MAX_FILE = 1_048_576
MAX_ROWS = 1000
MAX_COLUMNS = 32
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
NUMBER = re.compile(r"-?[0-9]{1,16}(?:\.[0-9]{1,8})?")
HEX = re.compile(r"#[0-9A-F]{6}")
SHA = re.compile(r"[0-9a-f]{64}")
TYPES = {"date", "category", "decimal"}
SPECIALISTS = {"local.sum@1", "local.mean@1"}
SENSITIVE_HEADERS = {
    "token", "authtoken", "accesstoken", "refreshtoken", "apikey", "password",
    "secret", "credential", "credentials", "authorization", "cookie", "path", "absolutepath",
}


class WorkbookError(ValueError):
    pass


def require(ok, reason="invalid_workbook"):
    if not ok:
        raise WorkbookError(reason)


def matches(pattern, value):
    return type(value) is str and bool(pattern.fullmatch(value))


def fields(value, names):
    require(type(value) is dict and value.keys() == set(names.split()))


def items(value, maximum):
    require(type(value) is list and len(value) <= maximum)
    return value


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False,
                       separators=(",", ":")) + "\n").encode("utf-8")


def digest(value):
    return sha256(encode(value)).hexdigest()


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "invalid_json")
    return obj


def parse(raw):
    def reject(_):
        raise WorkbookError("invalid_json")
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique, parse_constant=reject)
    except (UnicodeError, ValueError, RecursionError):
        raise WorkbookError("invalid_json") from None


def decimal_text(value):
    if not value:
        return "0"
    result = format(value, "f")
    return result.rstrip("0").rstrip(".") if "." in result else result


def category(value):
    require(type(value) is str and 0 < len(value) <= 80)
    require(value.strip() == value and value.isprintable())
    # Keep path-like values and common structured credential forms out of v1.
    require(not any(c in value for c in ("/", "\\", "~")) and not re.match(
        r"(?i)(?:[a-z]:|file:|bearer\s|-----begin|(?:api.?key|token|password)\s*[:=])", value
    ))
    return value


def cell(value, kind, *, importing=False):
    if kind == "decimal":
        if value is None or (importing and value == ""):
            return None
        require(matches(NUMBER, value))
        normal = decimal_text(Decimal(value))
        require(importing or normal == value)
        return normal
    if kind == "date":
        require(type(value) is str and len(value) == 10)
        try:
            require(date.fromisoformat(value).isoformat() == value)
        except ValueError:
            raise WorkbookError("invalid_date") from None
        return value
    return category(value)


def dataset_body(dataset):
    return {"columns": dataset["columns"], "rows": dataset["rows"]}


def validate_dataset(dataset):
    fields(dataset, "datasetId sourceSha256 snapshotSha256 columns rows")
    require(matches(SHA, dataset["sourceSha256"]) and matches(SHA, dataset["snapshotSha256"]))
    schema = {}
    for col in items(dataset["columns"], MAX_COLUMNS):
        fields(col, "name type")
        name, kind = col["name"], col["type"]
        require(type(name) is str and 0 < len(name) <= 60 and name.isidentifier())
        normalized = name.lower().replace("_", "")
        require(normalized not in SENSITIVE_HEADERS and name not in schema)
        require(type(kind) is str and kind in TYPES)
        schema[name] = kind
    require(bool(schema))
    for row in items(dataset["rows"], MAX_ROWS):
        require(type(row) is list and len(row) == len(schema))
        for value, kind in zip(row, schema.values()):
            cell(value, kind)
    require(dataset["snapshotSha256"] == digest(dataset_body(dataset)), "dataset_snapshot")
    return schema


def index(values, identifier, maximum):
    out = {}
    for obj in items(values, maximum):
        require(type(obj) is dict)
        value = obj.get(identifier)
        require(matches(ID, value) and value not in out)
        out[value] = obj
    return out


def validate_filter(selection, schema):
    if selection is None:
        return
    fields(selection, "column eq")
    key = selection["column"]
    require(type(key) is str and schema.get(key) in ("category", "date"), "filter_type")
    cell(selection["eq"], schema[key])


def calculate(project_id, chart, dataset, schema):
    names = list(schema)
    x_at, y_at = names.index(chart["x"]), names.index(chart["y"])
    selection = chart["filter"]
    filter_at = names.index(selection["column"]) if selection else None
    groups = {}
    with localcontext() as ctx:
        ctx.prec = 48
        ctx.rounding = ROUND_HALF_EVEN
        for row in dataset["rows"]:
            if selection and row[filter_at] != selection["eq"]:
                continue
            values = groups.setdefault(row[x_at], [])
            if row[y_at] is not None:
                values.append(Decimal(row[y_at]))
        series = []
        for key, values in sorted(groups.items()):
            value = None
            if values:
                total = sum(values)
                if chart["specialistId"] == "local.mean@1":
                    total = (total / len(values)).quantize(Decimal("0.00000001"))
                value = decimal_text(total)
            series.append([key, value])
    return {"projectId":project_id, **{key:chart[key] for key in ("chartId","sessionId","datasetId","specialistId")},
            "snapshotSha256":dataset["snapshotSha256"], "definitionSha256":digest(chart), "rows":series}


def expected_results(book):
    fields(book, "projectId datasets sessions charts results")
    require(matches(ID, book["projectId"]))
    datasets = index(book["datasets"], "datasetId", 16)
    schemas = {key:validate_dataset(data) for key, data in datasets.items()}
    sessions = index(book["sessions"], "sessionId", 64)
    for session in sessions.values():
        fields(session, "sessionId")
    charts = index(book["charts"], "chartId", 64)
    results = []
    for chart in charts.values():
        fields(chart, "chartId sessionId datasetId kind x y specialistId color filter")
        sid, did = chart["sessionId"], chart["datasetId"]
        require(matches(ID, sid) and sid in sessions and matches(ID, did) and did in schemas, "chart_lineage")
        schema = schemas[did]
        kind = chart["kind"]
        require(kind in ("line","bar") and type(chart["x"]) is str and type(chart["y"]) is str)
        require(schema.get(chart["x"]) == ("date" if kind == "line" else "category"))
        require(schema.get(chart["y"]) == "decimal")
        require(type(chart["specialistId"]) is str and chart["specialistId"] in SPECIALISTS)
        require(matches(HEX, chart["color"]))
        validate_filter(chart["filter"], schema)
        results.append(calculate(book["projectId"], chart, datasets[did], schema))
    return results


def validate(book):
    expected = expected_results(book)
    require(type(book["results"]) is list and book["results"] == expected, "result_mismatch")
    return book



def open_workbook(raw):
    require(0 < len(raw) <= MAX_FILE, "file_limit")
    envelope = parse(raw)
    fields(envelope, "format version payload sha256")
    require(envelope["format"] == FORMAT, "wrong_format")
    require(type(envelope["version"]) is int and envelope["version"] == 1, "unsupported_version")
    try:
        require(matches(SHA, envelope["sha256"]) and envelope["sha256"] == digest(envelope["payload"]), "checksum")
        return validate(envelope["payload"])
    except (UnicodeError, RecursionError):
        raise WorkbookError("invalid_payload") from None



if __name__ == "__main__":
    import sys
    try:
        edit = None
        if sys.argv[1:] == ["--filter"]:
            edit = parse(sys.stdin.buffer.readline(4096))
            fields(edit, "sessionId chartId filter")
            require(matches(ID, edit["sessionId"]) and matches(ID, edit["chartId"]))
        book = open_workbook(sys.stdin.buffer.read(MAX_FILE + 1))
        # Only display verified result series. Source rows stay out of the response.
        if edit is not None:
            chart = next((c for c in book["charts"] if c["chartId"] == edit["chartId"]
                          and c["sessionId"] == edit["sessionId"]), None)
            require(chart is not None, "session_owner")
            dataset = next(d for d in book["datasets"] if d["datasetId"] == chart["datasetId"])
            schema = {c["name"]: c["type"] for c in dataset["columns"]}
            validate_filter(edit["filter"], schema)
            chart = dict(chart, filter=edit["filter"])
            result = calculate(book["projectId"], chart, dataset, schema)
            output = {"chart": chart, "result": result}
        else:
            output = {key: book[key] for key in ("projectId", "sessions", "charts", "results")}
            output["filterColumns"] = {d["datasetId"]: [c["name"] for c in d["columns"]
                                       if c["type"] in ("category", "date")] for d in book["datasets"]}
        sys.stdout.buffer.write(encode(output))
    except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
        sys.exit(65)
