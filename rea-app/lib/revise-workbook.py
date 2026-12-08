"""Create a new v1 envelope using the verified input workbook and applied filters."""
import runpy
import sys
from pathlib import Path

rules = runpy.run_path(str(Path(__file__).with_name("open-workbook.py")))
require = rules["require"]

def revise(stream):
    line = stream.readline(131072)
    require(line.endswith(b"\n"))
    selections = rules["parse"](line)
    book = rules["open_workbook"](stream.read(rules["MAX_FILE"] + 1))
    require(isinstance(selections, list) and len(selections) == len(book["charts"]))
    for chart, selection in zip(book["charts"], selections):
        rules["fields"](selection, "sessionId chartId filter definitionSha256")
        require(all(chart[k] == selection[k] for k in ("chartId", "sessionId")))
        chart["filter"] = selection["filter"]
        require(rules["digest"](chart) == selection["definitionSha256"])
    book["results"] = rules["expected_results"](book)
    raw = rules["encode"]({"format":rules["FORMAT"], "version":1, "payload":book, "sha256":rules["digest"](book)})
    require(len(raw) <= rules["MAX_FILE"])
    return raw

if __name__ == "__main__":
    try:
        sys.stdout.buffer.write(revise(sys.stdin.buffer))
    except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
        sys.exit(65)
