"""Profile a bounded UTF-8 CSV without converting blanks to zero."""
import csv
from datetime import date
from decimal import Decimal
import io
from pathlib import Path
import re

MAX_BYTES = 100_000
MAX_ROWS = 1_000
MAX_COLUMNS = 64

DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
NUMBER = re.compile(r"[+-]?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?")
# A quoted field can contain a doubled quote. An unquoted field cannot contain quotes.
FIELD = re.compile(r'(?:"(?:[^"]|"")*"|[^,"\r\n]*)(?=,|\r|\n|\Z)')


def classify(cell):
    value = cell.strip()
    if not value:
        return "missing", None
    if DATE.fullmatch(value):
        try:
            return "date", date.fromisoformat(value)
        except ValueError:
            return "unknown", value
    if NUMBER.fullmatch(value):
        return "number", Decimal(value)
    return "text", value


def check_quotes(text):
    position = 0
    while position < len(text):
        match = FIELD.match(text, position)
        if match is None:
            raise ValueError("CSV 인용부호 형식이 잘못되었습니다.")
        position = match.end()
        if text.startswith("\r\n", position):
            position += 2
        else:
            position += 1


def inspect_csv(path):
    with Path(path).open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError(f"CSV는 {MAX_BYTES}바이트 이하로 선택하세요.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("UTF-8 CSV로 저장해 주세요.") from error
    if "\x00" in text:
        raise ValueError("CSV에 NUL 문자가 있습니다.")
    check_quotes(text)
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    try:
        names = [name.strip() for name in next(reader, [])]
        if not 1 <= len(names) <= MAX_COLUMNS or not all(names) or len(set(names)) != len(names):
            raise ValueError("서로 다른 빈칸 없는 열 이름이 1~64개 필요합니다.")
        kinds = {name: set() for name in names}
        missing = dict.fromkeys(names, 0)
        rows = 0
        for rows, row in enumerate(reader, 1):
            if rows > MAX_ROWS:
                raise ValueError("데이터는 1000행 이하여야 합니다.")
            if len(row) != len(names):
                raise ValueError(f"데이터 {rows}번째 행의 열 수가 다릅니다.")
            for name, cell in zip(names, row):
                kind, _ = classify(cell)
                if kind == "missing":
                    missing[name] += 1
                else:
                    kinds[name].add(kind)
    except csv.Error as error:
        raise ValueError("CSV 형식을 읽을 수 없습니다.") from error
    if rows == 0:
        raise ValueError("헤더 아래에 데이터 행이 필요합니다.")
    columns = {}
    for name, observed in kinds.items():
        kind = "mixed" if len(observed) > 1 else next(iter(observed), "unknown")
        columns[name] = {"type": kind, "missing": missing[name]}
    return {"rows": rows, "columns": columns}
