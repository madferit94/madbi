"""Compute weekly-sales@1 from a bounded CSV byte snapshot and an approved plan."""
import argparse
import csv
from datetime import date
from decimal import Context, Decimal, Inexact, localcontext
import io
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chart_plan import validate
from schema import MAX_BYTES, MAX_COLUMNS, MAX_ROWS, check_quotes, classify

VIEW_WEEKS = 12
MAX_HISTORY = 5200


def read_rows(raw):
    if len(raw) > MAX_BYTES:
        raise ValueError("CSV는 100000바이트 이하여야 합니다.")
    text = raw.decode("utf-8-sig")
    if "\x00" in text:
        raise ValueError("CSV에 NUL 문자가 있습니다.")
    check_quotes(text)
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    names = [name.strip() for name in next(reader, [])]
    if not 1 <= len(names) <= MAX_COLUMNS or not all(names) or len(set(names)) != len(names):
        raise ValueError("CSV 열 이름 또는 열 수가 잘못되었습니다.")
    types = {name: set() for name in names}
    rows = []
    for row in reader:
        if len(row) != len(names) or len(rows) >= MAX_ROWS:
            raise ValueError("CSV 행 또는 열 수가 허용 범위를 벗어났습니다.")
        typed = {}
        for name, cell in zip(names, row):
            kind, value = classify(cell)
            typed[name] = value
            if kind != "missing":
                types[name].add(kind)
        rows.append(typed)
    if not rows:
        raise ValueError("CSV 데이터 행이 없습니다.")
    columns = {}
    for name, kinds in types.items():
        kind = "mixed" if len(kinds) > 1 else next(iter(kinds), "unknown")
        columns[name] = {"type": kind}
    return rows, {"columns": columns}


def monday(day):
    return day.toordinal() - day.weekday()


def compute(raw, plan):
    rows, schema = read_rows(raw)
    validate(plan, schema)
    if plan["period"]["weeks"] != VIEW_WEEKS:
        raise ValueError("weekly-sales@1은 12주 표시 계획만 지원합니다.")
    date_field = plan["x"]["field"]
    sales_field = plan["y"]["field"]
    counts = {}
    totals = {}
    undated = 0
    anchor = None
    # All coefficient digits and decimal places together fit within the input bytes.
    # Adding at most 1000 rows needs at most three additional integer digits.
    with localcontext(Context(prec=len(raw) + 4)) as ctx:
        ctx.traps[Inexact] = True
        for row in rows:
            day = row[date_field]
            if day is None:
                undated += 1
                continue
            anchor = day if anchor is None else max(anchor, day)
            week = monday(day)
            count = counts.setdefault(week, {"rows": 0, "observed": 0})
            count["rows"] += 1
            value = row[sales_field]
            if value is not None:
                count["observed"] += 1
                totals[week] = totals.get(week, Decimal(0)) + value

    first, last = min(counts), monday(anchor)
    start_view = last - 7 * (VIEW_WEEKS - 1)
    if start_view < 1 or (last - first) // 7 + 1 > MAX_HISTORY:
        raise ValueError("표시 날짜 또는 전체 이력 길이가 지원 범위를 벗어났습니다.")

    history, view, counts_by_week = [], [], {}
    for ordinal in range(min(first, start_view), last + 1, 7):
        week = date.fromordinal(ordinal).isoformat()
        value = totals.get(ordinal)
        point = {"week": week, "value": None if value is None else format(value, "f")}
        if ordinal >= first:
            history.append(point)
            counts_by_week[week] = counts.get(ordinal, {"rows": 0, "observed": 0})
        if ordinal >= start_view:
            view.append(point)
    return {"format": "weekly-sales@1", "anchor_date": anchor.isoformat(),
            "history": history, "view": view, "counts_by_week": counts_by_week,
            "undated_rows": undated}


def unique_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("계획 JSON에 중복 키가 있습니다.")
        obj[key] = value
    return obj


def bounded_read(path, limit):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("입력 파일 크기가 상한을 초과했습니다.")
    return data


def main():
    cli = argparse.ArgumentParser(description="승인된 12주 계획의 주간 매출 실측을 JSON으로 출력합니다.")
    cli.add_argument("csv", type=Path)
    cli.add_argument("plan", type=Path)
    args = cli.parse_args()
    try:
        plan = json.loads(bounded_read(args.plan, 16384).decode("utf-8"), object_pairs_hook=unique_keys)
        result = compute(bounded_read(args.csv, MAX_BYTES), plan)
    except (ValueError, OSError, csv.Error, RecursionError) as exc:
        cli.exit(2, f"집계 중단 · {exc}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
