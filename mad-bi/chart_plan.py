"""Version 1 describes one bounded weekly sales plan."""
MAX_WEEKS = 104
SALES_FIELDS = ("매출", "매출액")


def keys(obj, expected):
    if not isinstance(obj, dict) or obj.keys() != set(expected):
        raise ValueError("계획의 필수 키 또는 허용 키가 맞지 않습니다.")


def validate(plan, schema):
    keys(plan, ("version", "chart", "x", "y", "period"))
    x, y, period = plan["x"], plan["y"], plan["period"]
    keys(x, ("type", "field", "grain", "week_start"))
    keys(y, ("type", "field", "aggregate"))
    keys(period, ("weeks", "anchor", "include_anchor_week"))
    if type(plan["version"]) is not int or plan["version"] != 1 or plan["chart"] != "line":
        raise ValueError("지원 범위는 버전 1 주간 매출 선 계획입니다.")
    weeks = period["weeks"]
    if (type(weeks) is not int or not 1 <= weeks <= MAX_WEEKS
            or period["anchor"] != "max_valid_date" or period["include_anchor_week"] is not True):
        raise ValueError("기간 또는 기준 주가 유효하지 않습니다.")
    columns = schema["columns"]
    if (not isinstance(x["field"], str) or columns.get(x["field"], {}).get("type") != "date"
            or (x["type"], x["grain"], x["week_start"]) != ("time", "week", "monday")):
        raise ValueError("시간축은 날짜 열의 월요일 시작 주간 단위여야 합니다.")
    if (y["field"] not in SALES_FIELDS or columns.get(y["field"], {}).get("type") != "number"
            or (y["type"], y["aggregate"]) != ("number", "sum")):
        raise ValueError("수치축은 확인된 매출 수치 열의 합계여야 합니다.")
