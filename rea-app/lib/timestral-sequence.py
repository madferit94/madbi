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
and their checksums match; it is judged exactly like the others and is used only when it wins."""
import json
import os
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
assert 1 <= N <= 60 and 1 <= len(series) <= 6 and all(len(v) >= 16 and np.isfinite(v).all() for v in series.values())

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
    "ses2": ("지수평활(느리게 · 0.2)", lambda p, h: np.full(h, ses(p, .2))),
    "ses5": ("지수평활(빠르게 · 0.5)", lambda p, h: np.full(h, ses(p, .5))),
    "trend": ("추세(최근 20회 직선)", trend),
    "timestral": ("Timestral(사전학습 모델)", lambda p, h: timestral(p, h)["p50"]),
    "blend": ("혼합(전체 평균 + Timestral)", lambda p, h: (np.full(h, np.mean(p)) + timestral(p, h)["p50"]) / 2),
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
    METHODS["madtime"] = ("MadTime(MadDL · 실험)", madtime)
BASE = "mean"
h = min(N, 8)

# Rolling origins per subject, counted from the start of each series.
plans = {}
for name, vals in series.items():
    n = len(vals)
    origins = list(range(12, n - h + 1))
    if len(origins) < 8:
        sys.exit(json.dumps({"error": f"‘{name}’의 회차가 {n}개입니다. 검증까지 하려면 {12 + h + 7}회 이상이 필요합니다."}, ensure_ascii=False))
    judge = origins[len(origins) // 2:]
    choose = [t for t in origins if t + h <= judge[0]]
    if len(choose) < 3:
        choose = origins[:len(origins) // 2]
    plans[name] = (choose, judge)

if MADTIME is not None:      # every past origin in one batch: the same numbers as one at a time, much faster
    keys = [(name, t) for name, (c, j) in plans.items() for t in sorted(set(c) | set(j))]
    guesses = madtime_net.median(MADTIME, [series[n][:t] for n, t in keys])
    for (n, t), g in zip(keys, guesses):
        mt_cache[(tuple(series[n][:t]), h)] = np.asarray(g[:h], dtype=float)

err = {m: {} for m in METHODS}        # err[m][(name, t)] = absolute errors over the h steps
resid = {m: [] for m in METHODS}      # actual - guess, for the range
for name, vals in series.items():
    choose, judge = plans[name]
    for t in sorted(set(choose) | set(judge)):
        past, actual = vals[:t], np.array(vals[t:t + h])
        for m, (_, f) in METHODS.items():
            guess = np.asarray(f(past, h), dtype=float)
            err[m][(name, t)] = np.abs(actual - guess)
            resid[m].extend((actual - guess).tolist())

def mae(m, which):
    keys = [(n, t) for n, (c, j) in plans.items() for t in (c if which == "choose" else j)]
    return float(np.mean([err[m][k].mean() for k in keys]))

score_choose = {m: mae(m, "choose") for m in METHODS}
score_judge = {m: mae(m, "judge") for m in METHODS}
chosen = min(METHODS, key=lambda m: (score_choose[m], m != BASE))
judge_keys = [(n, t) for n, (c, j) in plans.items() for t in j]
wins = sum(err[chosen][k].mean() < err[BASE][k].mean() for k in judge_keys)
if chosen == BASE:
    passed, used = None, BASE
else:
    wins = int(wins)
    passed = bool(score_judge[chosen] <= score_judge[BASE] * 0.9 and wins * 2 >= len(judge_keys))   # plain bool: numpy's is not JSON
    used = chosen if passed else BASE
label = lambda m: METHODS[m][0]

# Final forecast with the method in use; the range is how far that method was actually off on the past (10–90%).
lo, hi = np.percentile(resid[used], [10, 90])
future = {}
for name, vals in series.items():
    point = np.asarray(METHODS[used][1](vals, N), dtype=float)
    future[name] = {"p50": point, "p10": np.clip(point + lo, 0, None) if min(vals) >= 0 else point + lo, "p90": point + hi}

# Looking back once over a whole stretch: give the values up to the start of the last min(N, n/2) steps.
look = {}
for name, vals in series.items():
    k = min(N, len(vals) // 2)
    past, actual = vals[:-k], vals[-k:]
    look[name] = {"steps": k, "from": labels[name][-k], "actual": float(np.sum(actual)),
                  **{m: float(np.sum(METHODS[m][1](past, k))) for m in ("mean", "recent5", "timestral", used)}}

r1 = lambda v: round(float(v), 1)
r2 = lambda v: round(float(v), 2)
names = list(series)
stats = [{"label": f"{n} · 다음 {N}회 합계 예상", "value": f"{r1(future[n]['p50'].sum()):g}",
          "note": f"한 회 평균 {r2(future[n]['p50'].mean()):g} · 한 회 80% 범위 {r1(future[n]['p10'].mean()):g} ~ {r1(future[n]['p90'].mean()):g} · 지금까지 한 회 평균 {r2(np.mean(series[n])):g}"} for n in names]
stats.append({"label": "예측에 쓴 방법", "value": label(used),
              "note": (f"후보 {len(METHODS)}개를 앞쪽 시점에서 맞혀 보고 고름" + ("" if used == chosen else f" · 고른 {label(chosen)}이(가) 뒤쪽 시점에서 미달해 기준으로 예측"))})
stats.append({"label": "Timestral은 몇 위였나", "value": f"{len(METHODS)}개 중 {sorted(METHODS, key=lambda m: score_judge[m]).index('timestral') + 1}위",
              "note": f"뒤쪽 시점의 한 회 평균 오차 {r2(score_judge['timestral']):g} · 전체 평균 {r2(score_judge[BASE]):g}"})
if "madtime" in METHODS:
    stats.append({"label": "MadTime(실험)은 몇 위였나", "value": f"{len(METHODS)}개 중 {sorted(METHODS, key=lambda m: score_judge[m]).index('madtime') + 1}위",
                  "note": f"뒤쪽 시점의 한 회 평균 오차 {r2(score_judge['madtime']):g} · Timestral {r2(score_judge['timestral']):g} · 직접 학습한 MadDL 실험 모델"})
if len(names) == 2:
    a, b = names
    truth, said = look[a]["actual"] - look[b]["actual"], look[a][used] - look[b][used]
    if truth != 0:
        stats.append({"label": f"직전 {look[a]['steps']}회를 미리 예측했다면", "value": "누가 높을지 맞힘" if np.sign(truth) == np.sign(said) else "누가 높을지 반대로 예측",
                      "note": " / ".join(f"{n} 실제 {r1(look[n]['actual']):g} · 예측 {r1(look[n][used]):g}" for n in names)})

ranking = {"title": "예측법 순위 (뒤쪽 시점에서 채점)", "columns": ["예측법", "한 회 평균 오차(뒤쪽 시점)", "한 회 평균 오차(앞쪽 시점 · 고를 때)", "비고"],
           "rows": [[label(m), r2(score_judge[m]), r2(score_choose[m]), "기준" if m == BASE else ("고름" if m == chosen else "")]
                    for m in sorted(METHODS, key=lambda m: score_judge[m])]}
table_future = {"title": f"다음 {N}회 예상", "columns": ["회차", *[c for n in names for c in (f"{n} 예상", f"{n} 하한(10%)", f"{n} 상한(90%)")]],
                "rows": [[f"+{i + 1}", *[v for n in names for v in (r2(future[n]["p50"][i]), r2(future[n]["p10"][i]), r2(future[n]["p90"][i]))]] for i in range(N)]}
table_look = {"title": "직전 구간을 미리 예측했다면 (합계)", "columns": ["대상", "구간", "실제 합계", "전체 평균으로", "최근 5회 평균으로", "Timestral로", f"쓴 방법({label(used)})으로"],
              "rows": [[n, f"{look[n]['from']}부터 {look[n]['steps']}회", r1(look[n]["actual"]), r1(look[n]["mean"]), r1(look[n]["recent5"]), r1(look[n]["timestral"]), r1(look[n][used])] for n in names]}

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
past_label = f"지난 {k_back[names[0]]}회(실제)" if same_k else "지난 구간(실제)"
next_label = f"다음 {N}회(예상)"
picture = {"title": f"합계 비교 · {past_label}와 {next_label} · 예상 막대의 선은 80% 범위",
           "columns": ["구분", *names, *[c for n in names for c in (f"{n} 하한", f"{n} 상한")]],
           "rows": [[past_label, *[r1(np.sum(series[n][-k_back[n]:])) for n in names], *[None for n in names for _ in (0, 1)]],
                    [next_label, *[r1(cum[n]["mid"][-1]) for n in names], *[v for n in names for v in (r1(cum[n]["lo"][-1]), r1(cum[n]["hi"][-1]))]]],
           "chart": {"type": "bar", "x": "구분", "y": list(names), "errors": [{"of": n, "low": f"{n} 하한", "high": f"{n} 상한"} for n in names]}}

output = {
    "stats": stats,
    "tables": [table_future, ranking, table_look],
    "charts": [picture],
    "validation": {"label": f"고른 방법이 뒤쪽 시점에서 ‘전체 평균’보다 나았나", "value": f"{label(chosen)} · 한 회 평균 오차 {r2(score_judge[chosen]):g}",
                   "baseline": f"기준(전체 평균) {r2(score_judge[BASE]):g} · {len(judge_keys)}번 중 {wins}번 더 나음 · 10% 이상 작고 절반 이상 이겨야 통과" if chosen != BASE else "가장 단순한 기준이 가장 잘 맞았음",
                   "passed": passed},
    "assumptions": [f"대상 {len(names)}개 · " + ", ".join(f"{n} {len(series[n])}회" for n in names) + "를 순서대로 읽음",
                    f"후보 {len(METHODS)}개를 {h}회 앞 맞히기로 채점 · 고르는 시점과 판정하는 시점을 나눔",
                    "범위는 이 방법이 과거에 실제로 틀린 폭(10~90%)으로 정함 · 합계의 범위는 그 퍼짐을 회마다 따로 뽑아 더한 것(회차끼리 서로 독립이라고 가정)",
                    f"과거 오차의 치우침(한 회 평균 {bias:+.2f})은 범위에 넣지 않음: {'+면 실제가 예측보다 높았다는 뜻'}",
                    "회차 사이의 쉬는 기간, 규정·조직·환경의 변화는 반영하지 않음",
                    "Timestral은 사전학습 모델을 그대로 씀(이 자료로 다시 학습하지 않음)"] +
                   (["MadTime은 직접 설계·학습한 MadDL 실험 모델 · 이 자료로 다시 학습하지 않음 · 8회보다 멀리는 자기 예측을 이어 붙여 예측"] if "madtime" in METHODS else []),
    "notes": ([f"검증 미달: 고른 {label(chosen)}이(가) 전체 평균보다 충분히 낫지 않아 전체 평균으로 예측했습니다."] if passed is False else []) +
             ([f"순서나 값이 비어 제외한 행 {doc.get('skipped')}개"] if doc.get("skipped") else []) +
             ([f"MadTime(MadDL · 실험) 포함 · 학습 {MT_CFG.get('train_minutes')}분 · {MT_CFG.get('exported')} 내보냄"] if "madtime" in METHODS else ([MT_NOTE] if MT_NOTE else [])) +
             [f"Timestral-5M 포함 · 이 Mac에서 실행 · {int((time.time() - started) * 1000)}ms"],
}
print(json.dumps({"kind": "sequence", "output": output}, ensure_ascii=False, allow_nan=False))
