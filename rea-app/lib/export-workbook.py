"""Serialize verified v1 charts, using the product opener's existing rules."""
import runpy
import sys
from pathlib import Path

rules = runpy.run_path(str(Path(__file__).with_name("open-workbook.py")))
require = rules["require"]
encode = rules["encode"]
digest = rules["digest"]

def export(selection):
    project = selection["analysisId"]
    dataset_id = selection["datasetId"]
    names = selection["names"]
    kinds = selection["kinds"]
    rows = selection["rows"]
    require(len(rows) <= rules["MAX_ROWS"])
    # zip() silently drops the tail of a longer side: refuse instead of saving part.
    require(type(names) is list and type(kinds) is list and len(names) == len(kinds))
    require(all(type(row) is list and len(row) == len(kinds) for row in rows))
    columns = [{"name": name, "type": kind} for name, kind in zip(names, kinds)]
    normalized = [[rules["cell"](value, kind, importing=True)
                   for value, kind in zip(row, kinds)] for row in rows]
    dataset = {"datasetId": dataset_id, "sourceSha256": selection["sourceSha256"],
               "columns": columns, "rows": normalized}
    dataset["snapshotSha256"] = digest(rules["dataset_body"](dataset))
    definitions = selection.get("charts")
    if definitions is None:  # Original single-execution caller.
        definitions = [dict(selection, x=names[0], y=names[1])]
    require(type(definitions) is list and 1 <= len(definitions) <= 2)
    charts = [{"chartId": item["executionId"], "sessionId": project, "datasetId": dataset_id,
               "kind": "bar", "x": item["x"], "y": item["y"], "specialistId": item["specialistId"],
               "color": "#236658", "filter": item["filter"]} for item in definitions]
    book = {"projectId": project, "datasets": [dataset], "sessions": [{"sessionId": project}],
            "charts": charts, "results": []}
    book["results"] = rules["expected_results"](book)
    require(len(book["results"]) == len(definitions))
    for item, result in zip(definitions, book["results"]):
        require(result["chartId"] == item["executionId"])
        require(sorted(item["expectedRows"]) == result["rows"], "result_mismatch")
    packet = encode({"format": rules["FORMAT"], "version": 1,
                     "payload": book, "sha256": digest(book)})
    rules["open_workbook"](packet)
    return packet

if __name__ == "__main__":
    try:
        packet = export(rules["parse"](sys.stdin.buffer.read(rules["MAX_FILE"] + 1)))
        sys.stdout.buffer.write(packet)
    except rules["WorkbookError"] as error:
        sys.exit(66 if str(error) == "result_mismatch" else 65)
    except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
        sys.exit(65)
