#!/usr/bin/env python3
"""MadBI 실행 재현 스크립트 (Python 3 표준 라이브러리만 사용).

사용법:  python3 이_파일.py 원본.csv [결과를_쓸_새_파일.csv]

원본 CSV에서 아래 SPEC의 그룹별 합계/평균을 다시 계산해, MadBI가 같은 실행에서
내려준 결과 CSV와 바이트 단위로 같은지 확인합니다. 원본 파일이 실행 당시와 다르면
계산하지 않고 멈춥니다. 네트워크를 쓰지 않으며 원본 파일을 고치지 않습니다.

MadBI 안의 계산은 SPEC["sql"]의 SQL로 수행됐습니다. 이 스크립트는 그 SQL의 앞뒤
단계(조건에 맞는 행 고르기, 빈값 제외, 평균 반올림, 정렬)까지 포함해 같은 규칙을
Python으로 옮긴 것이고, MadBI가 내보낼 때 같은 원본으로 한 번 실행해 결과가 일치함을
확인한 뒤 제공합니다.
"""
import csv
import hashlib
import io
import json
import re
import sys
from decimal import Decimal, localcontext

SPEC = json.loads(r'''__MADBI_SPEC__''')

# The app trims with JavaScript's String.prototype.trim().
JS_SPACE = "\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
AMOUNT = re.compile(r"[+-]?(?:[0-9]{1,28}(?:\.[0-9]{1,10})?|\.[0-9]{1,10})")


class Stop(Exception):
    pass


def read_table(raw):
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise Stop("원본이 UTF-8이 아닙니다.") from None
    records = [record for record in csv.reader(io.StringIO(text, newline="")) if record]
    if not records:
        raise Stop("헤더가 없습니다.")
    return records[0], records[1:]


def column(columns, name):
    if columns.count(name) != 1:
        raise Stop("열 이름을 하나로 확인할 수 없습니다: " + name)
    return columns.index(name)


def cell(row, at):
    value = row[at] if at < len(row) else ""
    return "" if value is None else str(value)


def strip_zeros(text):
    return text.rstrip("0").rstrip(".") if "." in text else text


def mean_units(total, count):
    """Group total / count in 1e-8 units, exact ties to even (as the app does)."""
    raw = int(abs(total).scaleb(10))
    divisor = count * 100
    units, rest = divmod(raw, divisor)
    if 2 * rest > divisor or (2 * rest == divisor and units % 2):
        units += 1
    return -units if total < 0 else units


def mean_text(units):
    digits = str(abs(units)).rjust(9, "0")
    fraction = digits[-8:].rstrip("0")
    return ("-" if units < 0 else "") + digits[:-8] + ("." + fraction if fraction else "")


def calculate(columns, rows):
    group_at = column(columns, SPEC["groupColumn"])
    value_at = column(columns, SPEC["valueColumn"])
    selection = SPEC["filter"]
    if selection is not None:
        filter_at = column(columns, selection["column"])
        rows = [row for row in rows if cell(row, filter_at) == selection["value"]]
    mean = SPEC["operation"] == "mean"
    groups = {}
    with localcontext() as context:
        context.prec = 80
        for row in rows:
            group = cell(row, group_at).strip(JS_SPACE)
            amount = cell(row, value_at).strip(JS_SPACE)
            if not group:
                continue
            if not amount:
                if mean:
                    groups.setdefault(group, [])
                continue
            if not AMOUNT.fullmatch(amount):
                raise Stop("값 열에 일반 십진수가 아닌 값이 있습니다: " + amount)
            groups.setdefault(group, []).append(Decimal(amount))
        by_name = sorted(groups.items(), key=lambda item: item[0].encode("utf-8"))
        descending = SPEC["sort"] == "descending"
        if mean:
            listed = [(name, mean_units(sum(values), len(values)) if values else None) for name, values in by_name]
            known = [item for item in listed if item[1] is not None]
            known.sort(key=lambda item: -item[1] if descending else item[1])
            ordered = known + [item for item in listed if item[1] is None]
            output = [[name, None if units is None else mean_text(units)] for name, units in ordered]
        else:
            totals = [(name, sum(values, Decimal(0))) for name, values in by_name]
            if SPEC["sort"] in ("descending", "ascending"):
                totals.sort(key=lambda item: -item[1] if descending else item[1])
            output = [[name, strip_zeros(format(total.quantize(Decimal("0.0000000001")), "f"))] for name, total in totals]
    return output[:SPEC["limit"]]


def result_csv(rows):
    quote = lambda value: '"' + ("" if value is None else str(value)).replace('"', '""') + '"'
    return ("\r\n".join(",".join(quote(v) for v in row) for row in [SPEC["columns"], *rows]) + "\r\n").encode("utf-8")


def main(arguments):
    if arguments == ["--snapshot"]:  # MadBI's own check at export time: the stored table as JSON.
        table = json.load(sys.stdin.buffer)
        columns, rows = table["columns"], table["rows"]
        target = None
    elif len(arguments) in (1, 2):
        with open(arguments[0], "rb") as source:
            raw = source.read()
        if hashlib.sha256(raw).hexdigest() != SPEC["sourceSha256"]:
            raise Stop("이 파일은 실행 당시의 원본과 다릅니다(SHA-256 불일치). 계산하지 않았습니다.")
        columns, rows = read_table(raw)
        target = arguments[1] if len(arguments) == 2 else None
    else:
        raise Stop("사용법: python3 " + sys.argv[0] + " 원본.csv [결과를_쓸_새_파일.csv]")
    produced = result_csv(calculate(columns, rows))
    actual = hashlib.sha256(produced).hexdigest()
    if target is not None:
        with open(target, "xb") as out:  # never overwrites
            out.write(produced)
    same = actual == SPEC["resultSha256"]
    print(("일치" if same else "불일치") + " · 실행 " + SPEC["executionId"] + " · 결과 SHA-256 " + actual)
    return 0 if same else 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Stop as stop:
        print("중단 · " + str(stop), file=sys.stderr)
        sys.exit(2)
    except FileExistsError:
        print("중단 · 결과 파일이 이미 있습니다. 새 이름을 지정해 주세요.", file=sys.stderr)
        sys.exit(2)
