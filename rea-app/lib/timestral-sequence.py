"""MadNext: next N steps for each subject (races, months …), choosing among simple methods and the pinned offline
Timestral checkpoint by how well each would have done on the past.

Input  (stdin): {"series": {name: [values in order]}, "labels": {name: [step labels]}, "horizon": N, "skipped": k}
Output (stdout): {"kind": "sequence", "output": {stats, tables, charts, validation, assumptions, notes}}

How the method is chosen (no future value ever reaches a forecast):
  origins t = 12 … n-h: the first t values are given, the next h are guessed (h = min(N, 8)).
  The later half of the origins is the judge; the method is chosen only on origins whose guesses end before the
  first judge origin. The chosen method passes if, on the judge origins, its error is at least 10% below the plain
  mean of all past values and it is better on at least half of them. If it does not pass, the forecast uses the mean.
Nothing is fitted to the checkpoint: Timestral only reads the values it is given.
MadTime (MadDL, our own experimental network in <engine>/madtime_v1) joins as one more candidate when its files are present
and their checksums match; it is judged exactly like the others and is used only when it wins.

Numbers known ahead (optional, "known": columns such as the next opponent's strength or a planned promotion):
  "known": {name: {column: [one value per past step]}}, "known_future": {name: {column: [values of the coming steps]}}.
  A candidate "<method> + 미리 아는 정보" is the method's guess plus a straight-line correction of its past misses by these
  numbers. At every origin the line is fitted only on answers that lie before that origin, so it is judged like any
  other candidate and is used only when it wins. Without coming rows it is measured on the past but cannot be used."""
from datetime import date, datetime
import json
import os
import re
from pathlib import Path
import sys
import time

os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")


def offline(event, _args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("offline engine")


sys.addaudithook(offline)
ENGINE = Path(sys.argv[1]) / "forecast_v1"
sys.path.insert(0, str(ENGINE))
sys.path.insert(0, str(ENGINE / ".local/source"))
from provenance import verify
import numpy as np
import torch
from timestral import TimestralForecaster

started = time.time()
verify()
torch.set_num_threads(1)
torch.manual_seed(0)
engine = TimestralForecaster.from_pretrained(ENGINE / ".local/checkpoint", device="cpu", local_files_only=True, token=False)

# MadTime: optional. Missing or changed files leave it out; the forecast never depends on it being there.
MADTIME, MT_CFG, MT_NOTE = None, {}, ""
MT_DIR = Path(sys.argv[1]) / "madtime_v1"
if MT_DIR.is_dir():
    try:
        import hashlib
        manifest = json.loads((MT_DIR / "manifest.json").read_text(encoding="utf-8"))
        if set(manifest) != {"model.pt", "madtime_net.py", "config.json"} or any(
                hashlib.sha256((MT_DIR / f).read_bytes()).hexdigest() != h for f, h in manifest.items()):
            raise ValueError("checksum")
        sys.path.insert(0, str(MT_DIR))
        import madtime_net
        MT_CFG = json.loads((MT_DIR / "config.json").read_text(encoding="utf-8"))
        MADTIME = madtime_net.load(MT_DIR, MT_CFG)
    except Exception:
        MADTIME, MT_NOTE = None, "MadTime 파일을 확인하지 못해 이번에는 후보에서 뺌"
doc = json.load(sys.stdin)
N = int(doc["horizon"])
series = {k: [float(v) for v in vals] for k, vals in doc["series"].items()}
labels = doc["labels"]
assert 1 <= N <= 60 and 1 <= len(series) <= 12 and all(len(v) >= 16 and np.isfinite(v).all() for v in series.values())

# ---- numbers known ahead: one numeric matrix per subject for the past steps (X) and for the coming steps (XF)
KCOLS, X, XF, KNOTE, K_ASKED = [], {}, {}, [], N
_known, _coming = doc.get("known") or {}, doc.get("known_future") or {}
for col in list(next(iter(_known.values()), {}))[:3]:
    raw = [v for n in series for v in list(_known[n][col]) + list((_coming.get(n) or {}).get(col, []))]
    def num(v):
        try: f = float(v)
        except (TypeError, ValueError): return None
        return f if np.isfinite(f) else None
    filled = [v for v in raw if v is not None and str(v).strip() != ""]
    if not filled: KNOTE.append(f"‘{col}’ 열이 비어 있어 쓰지 않음"); continue
    if all(num(v) is not None for v in filled): enc = num
    else:
        kinds = sorted({str(v).strip() for v in filled})
        if len(kinds) != 2: KNOTE.append(f"‘{col}’ 열은 숫자가 아니고 값이 {len(kinds)}가지라 쓰지 않음(글자 열은 홈/원정처럼 두 가지일 때만)"); continue
        enc = lambda v, one=kinds[1]: None if v is None or str(v).strip() == "" else float(str(v).strip() == one)
        KNOTE.append(f"‘{col}’ 열은 ‘{kinds[1]}’이면 1, ‘{kinds[0]}’이면 0으로 읽음")
    vals_all = [enc(v) for v in filled]
    if len(set(vals_all)) < 2: KNOTE.append(f"‘{col}’ 열은 값이 모두 같아 쓰지 않음"); continue
    fill = float(np.mean(vals_all))          # a missing value counts as the usual one
    for n in series:
        past = [fill if enc(v) is None else enc(v) for v in _known[n][col]]
        nxt = [enc(v) for v in (_coming.get(n) or {}).get(col, [])]
        nxt = nxt[:nxt.index(None)] if None in nxt else nxt      # the coming rows count up to the first gap
        X.setdefault(n, []).append(past); XF.setdefault(n, []).append(nxt)
    KCOLS.append(col)
if KCOLS:
    coming = min(min(len(c) for c in XF[n]) for n in series)
    X = {n: np.array(X[n], dtype=float).T for n in series}
    HAVE_FUTURE = coming >= 1
    if HAVE_FUTURE:
        if coming < N: N = coming
        XF = {n: np.array([c[:N] for c in XF[n]], dtype=float).T for n in series}
else: HAVE_FUTURE = False

cache = {}
def timestral(past, h):
    key = (tuple(past), h)
    if key not in cache:
        f = engine.forecast(np.array(past[-1024:], dtype=np.float32), prediction_length=h)
        lv = list(f.quantile_levels)
        q = np.asarray(f.quantiles).reshape(h, len(lv))
        cache[key] = {p: q[:, lv.index(level)].astype(float) for p, level in (("p10", .1), ("p50", .5), ("p90", .9))}
    return cache[key]


def ses(past, alpha):
    level = past[0]
    for v in past[1:]:
        level = alpha * v + (1 - alpha) * level
    return level


def trend(past, h):
    window = np.array(past[-20:])
    slope, start = np.polyfit(np.arange(len(window)), window, 1)
    path = start + slope * np.arange(len(window), len(window) + h)
    return np.clip(path, min(past), max(past))      # a straight line is not allowed to leave the range already seen


METHODS = {
    "mean": ("전체 평균", lambda p, h: np.full(h, np.mean(p))),
    "recent5": ("최근 5회 평균", lambda p, h: np.full(h, np.mean(p[-5:]))),
    "recent10": ("최근 10회 평균", lambda p, h: np.full(h, np.mean(p[-10:]))),
    "last": ("마지막 값 그대로", lambda p, h: np.full(h, p[-1])),
    "ses2": ("천천히 따라가기(지수평활 0.2)", lambda p, h: np.full(h, ses(p, .2))),
    "ses5": ("최근 값을 더 중요하게(지수평활 0.5)", lambda p, h: np.full(h, ses(p, .5))),
    "trend": ("최근 흐름을 직선으로 잇기", trend),
    "timestral": ("Timestral(이미 학습된 공개 모델)", lambda p, h: timestral(p, h)["p50"]),
    "blend": ("전체 평균과 Timestral 반반", lambda p, h: (np.full(h, np.mean(p)) + timestral(p, h)["p50"]) / 2),
}
mt_cache = {}
def madtime(past, h):
    """Next h values from MadTime; beyond its 8 steps it reads its own guesses back in, 8 at a time."""
    key = (tuple(past), h)
    if key not in mt_cache:
        seq, out = list(past), []
        while len(out) < h:
            nxt = madtime_net.median(MADTIME, [seq])[0].tolist()
            out += nxt; seq += nxt
        mt_cache[key] = np.array(out[:h], dtype=float)
    return mt_cache[key]
if MADTIME is not None:
    METHODS["madtime"] = ("MadTime(직접 만든 모델)", madtime)
# Candidates that add the numbers known ahead to a plain method. They are scored after the plain ones (below).
KNOWN = {}
if KCOLS:
    for base in ("mean", "recent10", "madtime"):
        if base in METHODS: KNOWN["k_" + base] = base
    for key, base in KNOWN.items(): METHODS[key] = (METHODS[base][0] + " + 미리 아는 정보", None)
BASE = "mean"
# Rolling origins per subject, counted from the start of each series. The later half of the origins is the judge; the
# method is chosen only on origins whose guesses END before the first judge origin, so the choice never sees an answer
# the judgement uses. With short series 8 steps ahead leaves no such origins: the scoring horizon h is then shortened
# until every subject has at least 3 of them. If even 1 step ahead does not, the choice and the judgement would share
# answers: nothing is judged (판정 보류) and the plain mean is used.
# Many long series (ten teams of 700 games) would mean thousands of origins and minutes of waiting: past about 1,500 origins in
# all, every STRIDE-th origin is used instead (evenly spread, the same for every subject).
STRIDE = max(1, -(-sum(max(0, len(v) - 19) for v in series.values()) // 1500))
def plan_for(n, hh):
    origins = list(range(12, n - hh + 1, STRIDE))
    if len(origins) < 8: return None
    judge = origins[len(origins) // 2:]
    return [t for t in origins if t + hh <= judge[0]], judge
h, plans, HELD = None, {}, False
for hh in range(min(N, 8), 0, -1):
    trial = {name: plan_for(len(vals), hh) for name, vals in series.items()}
    if all(p and len(p[0]) >= 3 for p in trial.values()): h, plans = hh, trial; break
if h is None:
    h = min(N, 8); short = next((name for name, vals in series.items() if plan_for(len(vals), 1) is None), None)
    if short is not None:
        sys.exit(json.dumps({"error": f"‘{short}’의 회차가 {len(series[short])}개입니다. 검증까지 하려면 20회 이상이 필요합니다."}, ensure_ascii=False))
    HELD = True
    plans = {name: plan_for(len(vals), h) for name, vals in series.items()}
    plans = {name: (c if len(c) >= 3 else j[:0] + list(range(12, j[0])), j) for name, (c, j) in plans.items()}

if MADTIME is not None:      # every past origin in one batch: the same numbers as one at a time, much faster
    keys = [(name, t) for name, (c, j) in plans.items() for t in sorted(set(c) | set(j))]
    guesses = madtime_net.median(MADTIME, [series[n][:t] for n, t in keys])
    for (n, t), g in zip(keys, guesses):
        mt_cache[(tuple(series[n][:t]), h)] = np.asarray(g[:h], dtype=float)

err = {m: {} for m in METHODS}        # err[m][(name, t)] = absolute errors over the h steps
resid = {m: [] for m in METHODS}      # actual - guess, for the range
plain_guess = {b: {} for b in KNOWN.values()}
step_resid = {m: [] for m in METHODS}  # the same, one row of h steps per origin: how far off 1, 2 … h steps ahead
for name, vals in series.items():
    choose, judge = plans[name]
    for t in sorted(set(choose) | set(judge)):
        past, actual = vals[:t], np.array(vals[t:t + h])
        for m, (_, f) in METHODS.items():
            if m in KNOWN: continue
            guess = np.asarray(f(past, h), dtype=float)
            if m in KNOWN.values(): plain_guess[m][(name, t)] = guess
            err[m][(name, t)] = np.abs(actual - guess)
            resid[m].extend((actual - guess).tolist())
            step_resid[m].append(actual - guess)

def line_fit(rows):
    """Slope per known number by least absolute error (the score is absolute error; lopsided values would pull a
    least-squares line toward the mean). Returns (slopes, usual values): the correction is slopes · (x − usual)."""
    k = len(KCOLS)
    if len(rows) < max(12, 6 * k): return np.zeros(k), np.zeros(k)
    A = np.array([r[1] for r in rows]); y = np.array([r[0] for r in rows]); mid = A.mean(0); sd = A.std(0)
    if (sd == 0).any(): return np.zeros(k), mid
    Z = np.c_[np.ones(len(y)), (A - mid) / sd]; w = np.linalg.lstsq(Z, y, rcond=None)[0]
    for _ in range(15):
        g = 1 / np.sqrt(np.maximum(np.abs(y - Z @ w), 1e-6 * (np.abs(y).mean() + 1e-12))); w = np.linalg.lstsq(Z * g[:, None], y * g, rcond=None)[0]
    # few answers: a slope is mostly noise, so it is pulled toward 0 (answers of the same step count once)
    return w[1:] / sd * (len(rows) / h) / (len(rows) / h + 40 * k), mid
KFIT = {}
for key, base in KNOWN.items():
    # every (miss, known numbers) pair of the plain method, with the position of its answer
    pairs = sorted(((t + j, float(series[n][t + j] - g[j]), X[n][t + j]) for (n, t), g in plain_guess[base].items() for j in range(h)), key=lambda p: p[0])
    origins = sorted({t for (_, t) in plain_guess[base]}); every = max(1, len(origins) // 40); fit, at = None, 0
    for i, t in enumerate(origins):
        if fit is None or i % every == 0:
            while at < len(pairs) and pairs[at][0] < t: at += 1          # only answers that lie before this origin
            fit = line_fit([(p[1], p[2]) for p in pairs[:at]])
        for n in series:
            if (n, t) not in plain_guess[base]: continue
            guess = plain_guess[base][(n, t)] + (X[n][t:t + h] - fit[1]) @ fit[0]
            if min(series[n]) >= 0: guess = np.maximum(guess, 0)
            actual = np.array(series[n][t:t + h])
            err[key][(n, t)] = np.abs(actual - guess); resid[key].extend((actual - guess).tolist()); step_resid[key].append(actual - guess)
    KFIT[key] = line_fit([(p[1], p[2]) for p in pairs])
def run(m, name, t, steps):
    """The guess of method m for `steps` values after the first t of a subject (t = its length: the real forecast)."""
    vals = series[name]
    if m not in KNOWN: return np.asarray(METHODS[m][1](vals[:t], steps), dtype=float)
    x = X[name][t:t + steps] if t + steps <= len(vals) else XF[name][:steps]
    guess = np.asarray(METHODS[KNOWN[m]][1](vals[:t], steps), dtype=float) + (x - KFIT[m][1]) @ KFIT[m][0]
    return np.maximum(guess, 0) if min(vals) >= 0 else guess

def mae(m, which):
    keys = [(n, t) for n, (c, j) in plans.items() for t in (c if which == "choose" else j)]
    return float(np.mean([err[m][k].mean() for k in keys]))

score_choose = {m: mae(m, "choose") for m in METHODS}
score_judge = {m: mae(m, "judge") for m in METHODS}
# the plain methods are chosen and judged first, exactly as without known numbers
chosen = min((m for m in METHODS if m not in KNOWN), key=lambda m: (score_choose[m], m != BASE))
judge_keys = [(n, t) for n, (c, j) in plans.items() for t in j]
wins = sum(err[chosen][k].mean() < err[BASE][k].mean() for k in judge_keys)
if HELD:                      # the choice and the judgement would share answers: nothing is claimed, the plain mean is used
    passed, used = None, BASE
elif chosen == BASE:
    passed, used = None, BASE
else:
    wins = int(wins)
    passed = bool(score_judge[chosen] <= score_judge[BASE] * 0.9 and wins * 2 >= len(judge_keys))   # plain bool: numpy's is not JSON
    used = chosen if passed else BASE
label = lambda m: METHODS[m][0]
# Then the numbers known ahead: added to the method in use (or to the plain mean when that method has no such variant).
# Taken only if it was better on the choosing origins AND, on the judge origins, at least 3% better and better on at
# least half of them. So the same split decides it: chosen on the earlier origins, confirmed on the later ones.
K_WITH, K_GAIN, K_USED, used_plain = None, 0.0, False, used
if KNOWN and not HELD:
    K_WITH = "k_" + used if "k_" + used in KNOWN else "k_mean"
    K_GAIN = (1 - score_judge[K_WITH] / score_judge[used]) * 100
    k_wins = sum(err[K_WITH][k].mean() < err[used][k].mean() for k in judge_keys)
    K_OK = bool(score_choose[K_WITH] < score_choose[used] and K_GAIN >= 3 and k_wins * 2 >= len(judge_keys))
    if K_OK and HAVE_FUTURE: used, K_USED = K_WITH, True

# Final forecast with the method in use; the range is how far that method was actually off on the past (10–90%).
# Measured separately for each step ahead, so it opens from the last value like a fan; a farther step is never narrower
# than a nearer one, and steps past the scored horizon keep the last width.
lo, hi = np.percentile(np.array(step_resid[used]), [10, 90], axis=0)
lo, hi = np.minimum.accumulate(np.minimum(lo, 0)), np.maximum.accumulate(np.maximum(hi, 0))
lo, hi = (np.concatenate([b[:N], np.full(max(0, N - h), b[-1])]) for b in (lo, hi))
future = {}
for name, vals in series.items():
    point = run(used, name, len(vals), N)
    future[name] = {"p50": point, "p10": np.clip(point + lo, 0, None) if min(vals) >= 0 else point + lo, "p90": point + hi}

# Looking back once over a whole stretch: give the values up to the start of the last min(N, n/2) steps.
look = {}
for name, vals in series.items():
    k = min(N, len(vals) // 2)
    past, actual = vals[:-k], vals[-k:]
    look[name] = {"steps": k, "from": labels[name][-k], "actual": float(np.sum(actual)),
                  **{m: float(np.sum(run(m, name, len(vals) - k, k))) for m in ("mean", "recent5", "timestral", used)}}

r1 = lambda v: round(float(v), 1)
r2 = lambda v: round(float(v), 2)
names = list(series)

# ---- What the first screen says, in everyday words. Everything else goes behind ‘자세히 보기’.
def step_unit():
    """달, 주, 일 … read from the labels; 회 when they are not evenly spaced dates."""
    every = [l for ls in labels.values() for l in ls]
    if all(re.fullmatch(r"(19|20)\d\d", l) for l in every): return "년", "한 해"
    if all(re.fullmatch(r"\d{4}-\d{2}", l) for l in every): return "개월", "한 달"
    # Hourly readings: one hour apart, allowing a few missing hours (a meter that was off, rows left out for blanks).
    if all(re.match(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}", l) for l in every):
        try: hours = [(b - a).total_seconds() / 3600 for ls in labels.values() for a, b in zip(*(lambda d: (d, d[1:]))([datetime.fromisoformat(l[:19].replace(" ", "T")) for l in ls]))]
        except ValueError: hours = []
        if hours and sum(h == 1 for h in hours) >= .95 * len(hours) and all(h > 0 for h in hours): return "시간", "한 시간"
    if all(re.match(r"\d{4}-\d{2}-\d{2}(?:$|[T ])", l) for l in every):
        try: gaps = [(b - a).days for ls in labels.values() for a, b in zip(*(lambda d: (d, d[1:]))([date.fromisoformat(l[:10]) for l in ls]))]
        except ValueError: gaps = []
        if gaps and all(g == 1 for g in gaps): return "일", "하루"
        if gaps and all(g == 7 for g in gaps): return "주", "한 주"
        if gaps and all(28 <= g <= 31 for g in gaps): return "개월", "한 달"
    return "회", "한 회"
UNIT, EACH = step_unit()
VALUE = str(doc.get("value") or names[0])
UNITS = {"kmh": "km/h", "pct": "%", "mps": "m/s"}
suffix = re.search(r"_(kmh|pct|mps)$", VALUE, re.I)
MEASURE = (" " + UNITS[suffix.group(1).lower()]) if suffix else ""
plain = lambda s: re.sub(r"_+", " ", re.sub(r"_(kmh|pct|mps)$", "", str(s), flags=re.I)).strip()
# Adding up means something for sales or points, nothing for an average speed or a rate.
ADDS = (bool(re.search(r"매출|금액|수량|건수|비용|이익|판매|주문|승객|인원|점수|득점|합계|개수|횟수|sales|revenue|amount|qty|quantity|cost|profit|orders|count|points|total", VALUE, re.I))
        and not re.search(r"평균|비율|율$|률$|속도|구속|순위|가격|단가|avg|average|mean|rate|ratio|speed|rank|price", VALUE, re.I))
def say(v):
    v = float(v); a = abs(v)
    return f"{v:,.0f}" if a >= 1000 else f"{v:,.1f}" if a >= 1 or a == 0 else f"{v:.3g}"
stats = [{"label": f"{n} · 다음 {N}회 합계 예상", "value": f"{r1(future[n]['p50'].sum()):g}",
          "note": f"한 회 평균 {r2(future[n]['p50'].mean()):g} · 한 회 80% 범위 {r1(future[n]['p10'].mean()):g} ~ {r1(future[n]['p90'].mean()):g} · 지금까지 한 회 평균 {r2(np.mean(series[n])):g}"} for n in names]
stats.append({"label": "예측에 쓴 방법", "value": label(used),
              "note": ("기록이 짧아 시험하지 못하고 전체 평균으로 예상" if HELD else
                       f"방법 {len(METHODS) - len(KNOWN)}개 중 앞쪽 기록에서 가장 잘 맞아 고름(아래 순위는 뒤쪽 기록으로 다시 시험한 것)" + ("" if used_plain == chosen else f" · 고른 ‘{label(chosen)}’이(가) 시험에서 부족해 평균으로 예상"))
                      + (" · MadTime은 이번 후보에 없음" if "madtime" not in METHODS else "" if used_plain == "madtime" else " · MadTime도 겨뤘지만 고를 때는 이 방법이 더 잘 맞음")})
stats.append({"label": "Timestral은 몇 위", "value": f"{len(METHODS)}개 중 {sorted(METHODS, key=lambda m: score_judge[m]).index('timestral') + 1}위",
              "note": f"시험에서 평균 {r2(score_judge['timestral']):g}만큼 틀림 · 전체 평균은 {r2(score_judge[BASE]):g}"})
if "madtime" in METHODS:
    stats.append({"label": "MadTime은 몇 위", "value": f"{len(METHODS)}개 중 {sorted(METHODS, key=lambda m: score_judge[m]).index('madtime') + 1}위",
                  "note": f"시험에서 평균 {r2(score_judge['madtime']):g}만큼 틀림"})
K_SAY = ""
if KCOLS and K_WITH:
    slopes = " · ".join(f"{c}이(가) 1 크면 예상 {w:+.3g}" for c, w in zip(KCOLS, KFIT[K_WITH][0]))
    K_SAY = (f"미리 아는 정보({', '.join(KCOLS)})를 넣으니 지난 시험에서 오차가 {K_GAIN:.0f}% 더 줄어서 예상에 넣었어요." if K_USED else
             f"미리 아는 정보를 넣으면 지난 시험에서 오차가 {K_GAIN:.0f}% 줄었지만, 앞으로의 행이 없어 이번 예상에는 쓰지 못했어요." if K_OK else
             "미리 아는 정보는 지난 시험에서 뚜렷한 도움이 되지 않아 쓰지 않았어요.")
    stats.append({"label": "미리 아는 정보", "value": "예상에 반영함" if K_USED else "반영 안 함",
                  "note": f"{', '.join(KCOLS)} · {label(used_plain)}에 넣었을 때 시험 오차가 {abs(K_GAIN):.1f}% {'줄어듦' if K_GAIN > 0 else '늘어남'} · {len(judge_keys)}번 중 {int(k_wins)}번 더 나음"
                          + (f" · {slopes}" if K_USED else " · 3% 이상 줄고 절반 이상에서 나아야 반영")
                          + ("" if HAVE_FUTURE else " · 값은 비우고 이 열만 채운 앞으로의 행이 있어야 예상에 쓸 수 있음")})
elif KCOLS:
    K_SAY = "기록이 짧아 미리 아는 정보는 시험하지 못했어요."
if len(names) == 2:
    a, b = names
    truth, said = look[a]["actual"] - look[b]["actual"], look[a][used] - look[b][used]
    if truth != 0:
        stats.append({"label": f"직전 {look[a]['steps']}{UNIT} 구간을 미리 예측했다면", "value": "누가 높을지 맞힘" if np.sign(truth) == np.sign(said) else "누가 높을지 반대로 예측",
                      "note": " / ".join(f"{n} 실제 {r1(look[n]['actual']):g} · 예측 {r1(look[n][used]):g}" for n in names)})

ranking = {"title": "방법 순위 · 지난 기록으로 시험", "columns": ["방법", "시험에서 평균 틀린 정도", "고를 때 평균 틀린 정도", "비고"],
           "rows": [[label(m), r2(score_judge[m]), r2(score_choose[m]), "기준" if m == BASE else ("고름" if m == chosen else "")]
                    for m in sorted(METHODS, key=lambda m: score_judge[m])]}
table_future = {"title": f"다음 {N}{UNIT} 예상", "columns": ["회차", *[c for n in names for c in (f"{n} 예상", f"{n} 낮으면", f"{n} 높으면")]],
                "rows": [[f"{i + 1}{UNIT} 뒤", *[v for n in names for v in (r2(future[n]["p50"][i]), r2(future[n]["p10"][i]), r2(future[n]["p90"][i]))]] for i in range(N)]}
table_look = {"title": "지난 구간을 미리 예상했다면 (합계)", "columns": ["대상", "구간", "실제 합계", "전체 평균으로", "최근 5회 평균으로", "Timestral로", f"쓴 방법({label(used)})으로"],
              "rows": [[n, f"{look[n]['from']}부터 {look[n]['steps']}{UNIT}", r1(look[n]["actual"]), r1(look[n]["mean"]), r1(look[n]["recent5"]), r1(look[n]["timestral"]), r1(look[n][used])] for n in names]}

# Picture: the season so far, added up — the last stretch that really happened and the next N expected, each from 0.
# The expected total's range comes from drawing past errors of the method in use (each step independently, 4,000 draws),
# so it widens the further it goes; a step cannot fall below 0 when the values never did.
rng = np.random.default_rng(0)
pool = np.array(resid[used])
bias = float(pool.mean())
pool = pool - bias          # only the spread: the line is the forecast, the band shows how far around it the total may land
cum = {}
for n in names:
    paths = np.cumsum(future[n]["p50"][None, :] + rng.choice(pool, size=(4000, N)), axis=1)
    lo_path = np.percentile(paths, 10, axis=0)
    if min(series[n]) >= 0:
        lo_path = np.maximum(lo_path, 0)      # a running total of values that are never negative cannot go below 0
    cum[n] = {"mid": np.cumsum(future[n]["p50"]), "lo": lo_path, "hi": np.percentile(paths, 90, axis=0)}
    stats[names.index(n)]["note"] = f"합계 80% 범위 {r1(cum[n]['lo'][-1]):g} ~ {r1(cum[n]['hi'][-1]):g} · " + stats[names.index(n)]["note"]
k_back = {n: min(N, len(series[n]) // 2) for n in names}
same_k = len(set(k_back.values())) == 1
past_label = f"지난 {k_back[names[0]]}{UNIT}(실제)" if same_k else "지난 구간(실제)"
next_label = f"다음 {N}{UNIT}(예상)"
picture = {"title": f"합계 비교 · {past_label}와 {next_label} · 예상 막대의 선은 대체로 들어가는 범위",
           "columns": ["구분", *names, *[c for n in names for c in (f"{n} 하한", f"{n} 상한")]],
           "rows": [[past_label, *[r1(np.sum(series[n][-k_back[n]:])) for n in names], *[None for n in names for _ in (0, 1)]],
                    [next_label, *[r1(cum[n]["mid"][-1]) for n in names], *[v for n in names for v in (r1(cum[n]["lo"][-1]), r1(cum[n]["hi"][-1]))]]],
           "chart": {"type": "bar", "x": "구분", "y": list(names), "errors": [{"of": n, "low": f"{n} 하한", "high": f"{n} 상한"} for n in names]}}

# The first picture: what happened lately, then the forecast (dashed) and its range opening from the last value.
back = min(max(3 * N, 24), 60, *(len(v) for v in series.values()))
one = len(names) == 1
real = {n: ("실제" if one else n) for n in names}
guess_of = {n: ("예상" if one else f"{n} 예상") for n in names}
edge = {n: (("낮으면", "높으면") if one else (f"{n} 낮으면", f"{n} 높으면")) for n in names}
# Subjects may have different dates: then the rows count steps back from the last one instead.
shared = all(labels[n][-back:] == labels[names[0]][-back:] for n in names)
rows = []
for i in range(back):
    at = i - back
    rows.append([labels[names[0]][at] if shared else f"{-at}{UNIT} 전" if at < -1 else "마지막", *[r2(series[n][at]) for n in names],
                 *[(r2(series[n][-1]) if at == -1 else None) for n in names], *[(r2(series[n][-1]) if at == -1 else None) for n in names for _ in (0, 1)]])
for i in range(N):
    rows.append([f"{i + 1}{UNIT} 뒤", *[None for n in names], *[r2(future[n]["p50"][i]) for n in names],
                 *[v for n in names for v in (r2(future[n]["p10"][i]), r2(future[n]["p90"][i]))]])
flow = {"title": "지난 기록과 예상", "columns": ["시점", *real.values(), *guess_of.values(), *[c for n in names for c in edge[n]]], "rows": rows,
        "chart": {"type": "line", "x": "시점", "y": [*real.values(), *guess_of.values()], "dashed": list(guess_of.values()),
                  "follows": {guess_of[n]: real[n] for n in names},
                  "bands": [{"of": guess_of[n], "low": edge[n][0], "high": edge[n][1], "label": "예상 범위" if one else ""} for n in names] if len(names) <= 2 else []}}

lead = []
for n in names:
    mid, low, high = future[n]["p50"], float(future[n]["p10"].min()), float(future[n]["p90"].max())
    each = f"{EACH}에 약 {say(mid.mean())}{MEASURE}, 대체로 {say(low)}~{say(high)} 사이"
    head = f"{n} · " if not one else ""
    lead.append({"label": f"{head}다음 {N}{UNIT} 합계", "value": f"약 {say(mid.sum())}{MEASURE}", "note": each} if ADDS else
                {"label": f"{head}다음 {N}{UNIT}", "value": f"약 {say(mid.mean())}{MEASURE}", "note": f"대체로 {say(low)}~{say(high)} 사이로 예상돼요"})
if HELD: trust = "기록이 짧아서 시험해 보지 못했어요. 지금까지의 평균으로 예상했어요."
elif chosen == BASE: trust = "지난 기록으로 시험해 보니 단순 평균이 가장 잘 맞아서, 평균으로 예상했어요."
elif passed: trust = f"지난 기록으로 {len(judge_keys)}번 시험했고, " + (f"{wins}번 모두" if wins == len(judge_keys) else f"그중 {wins}번은") + " 단순 평균보다 잘 맞았어요."
else: trust = f"지난 기록으로 {len(judge_keys)}번 시험했는데, 단순 평균보다 뚜렷하게 낫지 않았어요. 그래서 평균으로 예상했어요."
if N > h: trust += f" 시험은 {h}{UNIT} 앞까지만 했어요."
if K_SAY: trust += " " + K_SAY
simple = {"title": f"다음 {N}{UNIT} {plain(VALUE)} 예상", "lead": len(lead), "trust": trust}

# The method actually used comes first: the specialist is named MadTime, but the forecast may come from another candidate.
stats.insert(0, stats.pop(next(i for i, s in enumerate(stats) if s["label"] == "예측에 쓴 방법")))
stats = lead + [s for s in stats if "회 합계 예상" not in s["label"]]
far = N > h      # scored h steps ahead only: nothing here verifies the total over N steps
output = {
    "simple": simple,
    "stats": stats,
    "tables": [table_future, ranking, table_look] if ADDS else [table_future, ranking],
    "charts": [flow, picture] if ADDS else [flow],
    "validation": ({"label": "판정 보류 · 자료가 짧음", "value": "고르는 시점과 판정하는 시점의 정답이 겹쳐 판정하지 않음",
                    "baseline": "전체 평균으로 예측 · 회차가 더 쌓이면 판정할 수 있음", "passed": None} if HELD else
                   {"label": f"단순 평균보다 나았나 ({h}{UNIT} 앞까지 시험)", "value": f"{label(chosen)} · 평균 {r2(score_judge[chosen]):g}만큼 틀림",
                    "baseline": f"단순 평균은 {r2(score_judge[BASE]):g}만큼 틀림 · {len(judge_keys)}번 중 {wins}번 더 나음 · 10% 이상 덜 틀리고 절반 이상 이겨야 통과" if chosen != BASE else "가장 단순한 기준이 가장 잘 맞았음",
                    "passed": passed}),
    "assumptions": [f"대상 {len(names)}개 · " + ", ".join(f"{n} {len(series[n])}회" for n in names) + "를 순서대로 읽음",
                    f"후보 {len(METHODS)}개를 {h}{UNIT} 앞 맞히기로 채점 · " + ("고르는 시점과 판정하는 시점을 나눌 수 없어 판정 보류" if HELD else "고르는 시점과 판정하는 시점을 나눔(정답이 겹치지 않음)")
                    + (f" · 기록이 많아 {STRIDE}{UNIT}마다 한 번씩 시험" if STRIDE > 1 else "")
                    + (f" · 자료가 짧아 채점 길이를 {min(N, 8)}{UNIT} 앞에서 {h}{UNIT} 앞까지로 줄임" if h < min(N, 8) and not HELD else ""),
                    f"예상 범위는 같은 방법이 지난 기록에서 1{UNIT} 앞, 2{UNIT} 앞 … 을 실제로 틀린 폭(열 번 중 여덟 번) · 먼 쪽이 가까운 쪽보다 좁아지지 않게 맞춤" + (f" · {h}{UNIT}보다 먼 쪽은 {h}{UNIT}째 폭을 그대로 씀" if N > h else ""),
                    f"과거 오차의 치우침({EACH} 평균 {bias:+.2f})은 합계의 범위에 넣지 않음: {'+면 실제가 예측보다 높았다는 뜻'}",
                    "회차 사이의 쉬는 기간, 규정·조직·환경의 변화는 반영하지 않음",
                    "Timestral은 사전학습 모델을 그대로 씀(이 자료로 다시 학습하지 않음)"] +
                   ([f"MadTime은 직접 설계·학습한 MadDL 실험 모델 · 이 자료로 다시 학습하지 않음 · 8{UNIT}보다 멀리는 자기 예측을 이어 붙여 예측"] if "madtime" in METHODS else []),
    "notes": ([f"미리 아는 정보: {', '.join(KCOLS)} · 각 시점에서 그보다 앞선 기록의 빗나간 정도만으로 직선을 맞춤 · 빈 값은 평소 값으로 봄"] if KCOLS else []) + KNOTE[:2] +
             ([f"앞으로의 행이 {N}개라 {K_ASKED}{UNIT} 대신 {N}{UNIT} 앞까지 예상했습니다."] if KCOLS and N < K_ASKED else []) +
             ([f"채점은 {h}{UNIT} 앞까지만 했습니다. {N}{UNIT} 합계가 얼마나 맞는지는 따로 검증하지 않았습니다."] if far else []) +
             ([f"검증 미달: 고른 {label(chosen)}이(가) 전체 평균보다 충분히 낫지 않아 전체 평균으로 예측했습니다."] if passed is False else []) +
             ([f"순서나 값이 비어 제외한 행 {doc.get('skipped')}개"] if doc.get("skipped") else []) +
             ([f"MadTime(MadDL · 실험) 포함 · 학습 {MT_CFG.get('train_minutes')}분 · {MT_CFG.get('exported')} 내보냄"] if "madtime" in METHODS else ([MT_NOTE] if MT_NOTE else [])) +
             [f"Timestral-5M 포함 · 이 Mac에서 실행 · {int((time.time() - started) * 1000)}ms"],
}
print(json.dumps({"kind": "sequence", "output": output}, ensure_ascii=False, allow_nan=False))
