# MadPair · 두 대상 비교 (v0.3). 같은 경기를 함께 치른 두 대상(예: 같은 팀 두 선수)을 세 가지로 본다.
#   ① 같은 조건에서의 격차(pace)  ② 격차의 흐름과 다음 경기 범위(trend)  ③ 다음 시즌 가상 계산(season)
# 세 부분은 각각 독립된 계산이며 아래에 그대로 들어 있다. 필요한 열이 없는 부분은 건너뛴다.
import numpy as np, pandas as pd

_PARTS = {
'pace': r'''# 짝 비교 페이스 모델. 입력 df: 랩 단위 표. 결과: 경기별 A−B 격차(%)와 요약, 검증.
# 경기마다 선형 모델: 기록 = 대상 + 타이어 종류 + 타이어 사용 랩 수(종류별) + 랩 번호(연료).
import numpy as np, pandas as pd

def _fit(frame, cols):
    """Least squares with dummies. Returns coefficients, design columns and residual variance."""
    X = pd.get_dummies(frame[[cols['entity'], cols['compound']]].astype(str), drop_first=True, dtype=float)
    for kind in sorted(frame[cols['compound']].astype(str).unique()):
        X['age:' + kind] = np.where(frame[cols['compound']].astype(str) == kind, frame[cols['age']].astype(float), 0.0)
    X['lap'] = frame[cols['lap']].astype(float)
    X.insert(0, 'const', 1.0)
    y = frame[cols['value']].astype(float).values
    beta, *_ = np.linalg.lstsq(X.values, y, rcond=None)
    resid = y - X.values @ beta
    dof = max(1, len(y) - np.linalg.matrix_rank(X.values))
    cov = np.linalg.pinv(X.values.T @ X.values) * (resid @ resid / dof)
    return beta, list(X.columns), cov

def _predict(frame, cols, beta, names, entities, kinds):
    X = pd.DataFrame(0.0, index=frame.index, columns=names)
    X['const'] = 1.0
    for n in names:
        if n.startswith(cols['entity'] + '_'): X[n] = (frame[cols['entity']].astype(str) == n[len(cols['entity']) + 1:]).astype(float)
        elif n.startswith(cols['compound'] + '_'): X[n] = (frame[cols['compound']].astype(str) == n[len(cols['compound']) + 1:]).astype(float)
        elif n.startswith('age:'): X[n] = np.where(frame[cols['compound']].astype(str) == n[4:], frame[cols['age']].astype(float), 0.0)
    X['lap'] = frame[cols['lap']].astype(float)
    return X.values @ beta

def _in_order(frame, col):
    """Sort by a race-order column the way people mean it: numbers as numbers (1, 2, 10), dates as dates, text last."""
    num = pd.to_numeric(frame[col], errors='coerce')
    if num.notna().all(): key = num
    else:
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore'); when = pd.to_datetime(frame[col], errors='coerce', utc=True)
        key = when if when.notna().all() else frame[col].astype(str)
    return frame.assign(_k=key.values).sort_values('_k', kind='stable').drop(columns='_k').reset_index(drop=True)

def run(df, inputs):
    c = inputs
    need = [c[k] for k in ('entity', 'group', 'value', 'order', 'label', 'compound', 'age', 'lap')]
    missing = [n for n in need if n not in df.columns]
    if missing: raise SystemExit('필요한 열이 없습니다: ' + ', '.join(missing))
    A, B = str(c['a']), str(c['b'])
    d = df.copy()
    for n in (c['value'], c['age'], c['lap']): d[n] = pd.to_numeric(d[n], errors='coerce')
    total = len(d)
    keep = d[c['value']].notna() & d[c['age']].notna() & (d[c['lap']] > 1) & d[c['compound']].isin(['SOFT', 'MEDIUM', 'HARD'])
    for flag in ('pit_in', 'pit_out', 'neutral'):
        if flag in d.columns: keep &= pd.to_numeric(d[flag], errors='coerce').fillna(0) == 0
    d = d[keep]
    d = d[d[c['value']] <= d.groupby(c['group'])[c['value']].transform('median') * 1.07]
    clean = len(d)
    rows, errs_model, errs_base = [], [], []
    rng = np.random.default_rng(7)
    for key, race in d.groupby(c['group']):
        pair = race[race[c['entity']].astype(str).isin([A, B])]
        if pair[c['entity']].nunique() < 2 or pair.groupby(c['entity']).size().min() < 8: continue
        beta, names, cov = _fit(race, c)
        vec = np.array([(1.0 if n == f"{c['entity']}_{A}" else 0.0) - (1.0 if n == f"{c['entity']}_{B}" else 0.0) for n in names])
        gap, se = float(vec @ beta), float(np.sqrt(max(0.0, vec @ cov @ vec)))
        base = float(race[c['value']].median())
        rows.append({'순서': str(race[c['order']].iloc[0]), '경기': str(race[c['label']].iloc[0]), '격차(%)': round(gap / base * 100, 3), '격차_초': round(gap, 3),
                     '오차_초': round(se, 3), f'{A}_랩': int((pair[c['entity']].astype(str) == A).sum()), f'{B}_랩': int((pair[c['entity']].astype(str) == B).sum())})
        # Validation: hide one fifth of the stints of this race, fit on the rest, predict the hidden laps.
        stint = race[c['entity']].astype(str) + '-' + (race['stint'].astype(str) if 'stint' in race.columns else (race[c['lap']] // 10).astype(str))
        ids = stint.unique(); hidden = set(rng.choice(ids, max(1, len(ids) // 5), replace=False))
        train, test = race[~stint.isin(hidden)], race[stint.isin(hidden)]
        test = test[test[c['entity']].astype(str).isin(train[c['entity']].astype(str).unique()) & test[c['compound']].astype(str).isin(train[c['compound']].astype(str).unique())]
        if len(train) > 30 and len(test):
            b2, n2, _ = _fit(train, c)
            errs_model.append(np.abs(_predict(test, c, b2, n2, None, None) - test[c['value']].values))
            means = train.groupby(train[c['entity']].astype(str))[c['value']].mean()
            errs_base.append(np.abs(test[c['entity']].astype(str).map(means).values - test[c['value']].values))
    if not rows: raise SystemExit(f'{A}와 {B}가 함께 달린 경기를 찾지 못했습니다. 대상 값과 열을 확인해 주세요.')
    g = _in_order(pd.DataFrame(rows), '순서')
    x = g['격차(%)']
    def band(s):
        boot = [float(np.median(rng.choice(s.values, len(s)))) for _ in range(2000)]
        return float(np.percentile(boot, 2.5)), float(np.percentile(boot, 97.5))
    lo, hi = band(x)
    half = len(g) // 2
    recent = x.tail(min(10, len(x)))
    rlo, rhi = band(recent)
    faster = lambda s: (int((s < 0).sum()), int((s > 0).sum()))
    wa, wb = faster(x)
    scored = bool(errs_model)          # small tables may leave no stint to hide
    mae, base = (float(np.concatenate(errs_model).mean()), float(np.concatenate(errs_base).mean())) if scored else (float('nan'), float('nan'))
    lead = B if x.median() > 0 else A
    return {
        'stats': [
            {'label': f'대표 랩 격차(중간값) · +면 {A}가 느림', 'value': f'{x.median():+.2f}%', 'note': f'95% 범위 {lo:+.2f} ~ {hi:+.2f}%' + (' · 0을 포함: 차이가 확실하지 않음' if lo <= 0 <= hi else f' · {lead}가 빠름')},
            {'label': '빠른 경기 수', 'value': f'{A} {wa} · {B} {wb}', 'note': f'함께 달린 {len(g)}경기'},
            {'label': f'최근 {len(recent)}경기 격차', 'value': f'{recent.median():+.2f}%', 'note': f'95% 범위 {rlo:+.2f} ~ {rhi:+.2f}%' + (' · 0을 포함' if rlo <= 0 <= rhi else '')},
            {'label': '앞 절반 → 뒤 절반', 'value': f'{x.iloc[:half].median():+.2f}% → {x.iloc[half:].median():+.2f}%', 'note': '격차가 좁혀졌는지 벌어졌는지'},
        ],
        'tables': [{'title': '경기별 격차', 'columns': list(g.columns), 'rows': g.values.tolist()}],
        'charts': [{'title': f'경기별 격차 (%) · +면 {A}가 느림', 'columns': ['경기', '격차(%)'], 'rows': [[f"{r['순서'][:10]} {r['경기'][:14]}", r['격차(%)']] for r in g.to_dict('records')],
                    'chart': {'type': 'bar', 'x': '경기', 'y': ['격차(%)']}}],
        'brief': (f'가려 둔 랩 오차 {mae:.2f}초, 모델 없이 {base:.2f}초' if scored else '가려 둘 랩이 부족해 재지 못함'),
        'validation': {'label': '가려 둔 스틴트의 랩 기록 맞히기(같은 경기 안에서)', 'value': f'평균 오차 {mae:.2f}초' if scored else '잴 수 없음(가려 둘 스틴트가 부족)', 'baseline': f'모델 없이(그 선수의 경기 평균) {base:.2f}초' if scored else '', 'passed': bool(scored and mae < base)},
        'assumptions': ['경기마다 타이어 종류·사용 랩 수·랩 번호(연료)를 같게 놓고 비교', '첫 랩, 피트 진입·진출 랩, 세이프티카 구간, 비 타이어, 경기 중간 기록보다 7% 넘게 느린 랩은 제외',
                        '대표값은 평균이 아니라 중간값(비정상적인 한두 경기의 영향을 줄임)'],
        'notes': [f'전체 {total:,}랩 중 {clean:,}랩 사용', '앞차에 막힌 랩은 7% 기준으로만 걸러 일부 남아 있을 수 있음', '차량 세팅·전략 지시 같은 자료에 없는 요인은 반영하지 못함', '검증은 같은 경기의 랩을 맞히는 것으로, 다음 경기에서도 같은 격차라는 뜻은 아님'],
    }
''',
'trend': r'''# 격차 추이 모델. 경기별 A−B 페이스 격차(짝 비교 페이스 모델과 같은 방법)를 시간 순서로 놓고,
# 최근 경기에 무게를 더 주는 지수평활로 지금 수준을 추정해 다음 경기들의 격차 범위를 낸다.
import numpy as np, pandas as pd

def _fit(frame, cols):
    """Least squares with dummies. Returns coefficients, design columns and residual variance."""
    X = pd.get_dummies(frame[[cols['entity'], cols['compound']]].astype(str), drop_first=True, dtype=float)
    for kind in sorted(frame[cols['compound']].astype(str).unique()):
        X['age:' + kind] = np.where(frame[cols['compound']].astype(str) == kind, frame[cols['age']].astype(float), 0.0)
    X['lap'] = frame[cols['lap']].astype(float)
    X.insert(0, 'const', 1.0)
    y = frame[cols['value']].astype(float).values
    beta, *_ = np.linalg.lstsq(X.values, y, rcond=None)
    resid = y - X.values @ beta
    dof = max(1, len(y) - np.linalg.matrix_rank(X.values))
    cov = np.linalg.pinv(X.values.T @ X.values) * (resid @ resid / dof)
    return beta, list(X.columns), cov

def _in_order(frame, col):
    """Sort by a race-order column the way people mean it: numbers as numbers (1, 2, 10), dates as dates, text last."""
    num = pd.to_numeric(frame[col], errors='coerce')
    if num.notna().all(): key = num
    else:
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore'); when = pd.to_datetime(frame[col], errors='coerce', utc=True)
        key = when if when.notna().all() else frame[col].astype(str)
    return frame.assign(_k=key.values).sort_values('_k', kind='stable').drop(columns='_k').reset_index(drop=True)

def _gaps(df, c):
    A, B = str(c['a']), str(c['b'])
    d = df.copy()
    for n in (c['value'], c['age'], c['lap']): d[n] = pd.to_numeric(d[n], errors='coerce')
    keep = d[c['value']].notna() & d[c['age']].notna() & (d[c['lap']] > 1) & d[c['compound']].isin(['SOFT', 'MEDIUM', 'HARD'])
    for flag in ('pit_in', 'pit_out', 'neutral'):
        if flag in d.columns: keep &= pd.to_numeric(d[flag], errors='coerce').fillna(0) == 0
    d = d[keep]
    d = d[d[c['value']] <= d.groupby(c['group'])[c['value']].transform('median') * 1.07]
    rows = []
    for key, race in d.groupby(c['group']):
        pair = race[race[c['entity']].astype(str).isin([A, B])]
        if pair[c['entity']].nunique() < 2 or pair.groupby(c['entity']).size().min() < 8: continue
        beta, names, _ = _fit(race, c)
        vec = np.array([(1.0 if n == f"{c['entity']}_{A}" else 0.0) - (1.0 if n == f"{c['entity']}_{B}" else 0.0) for n in names])
        rows.append({'순서': str(race[c['order']].iloc[0]), '경기': str(race[c['label']].iloc[0]), '격차(%)': float(vec @ beta) / float(race[c['value']].median()) * 100})
    return _in_order(pd.DataFrame(rows, columns=['순서', '경기', '격차(%)']), '순서')

def _smooth(x, alpha):
    level, out = x[0], []
    for v in x:
        out.append(level)             # forecast for this race made before seeing it
        level = alpha * v + (1 - alpha) * level
    return np.array(out), level

def run(df, inputs):
    c = inputs
    missing = [c[k] for k in ('entity', 'group', 'value', 'order', 'label', 'compound', 'age', 'lap') if c[k] not in df.columns]
    if missing: raise SystemExit('필요한 열이 없습니다: ' + ', '.join(missing))
    A, B = str(c['a']), str(c['b'])
    g = _gaps(df, c)
    if not len(g): raise SystemExit(f'{A}와 {B}가 같은 경기에서 비교할 만큼 달린 기록이 없습니다(타이어 SOFT·MEDIUM·HARD, 선수당 8랩 이상 필요).')
    if len(g) < 8: raise SystemExit(f'{A}와 {B}가 함께 달린 경기가 {len(g)}번뿐이라 추이를 볼 수 없습니다(8경기 이상 필요).')
    raw = g['격차(%)'].values.astype(float)
    alphas = np.round(np.arange(0.05, 0.65, 0.05), 2)
    def clipped(v):                       # one or two abnormal races (rain, damage) would drag the level: cap at the middle 90% of the races given
        lo, hi = np.percentile(v, [5, 95]); return np.clip(v, lo, hi)
    def choose(v):                        # the smoothing weight that predicted the races in v best, each from the races before it
        if len(v) < 5: return 0.3
        return float(min(alphas, key=lambda a: float(np.mean(np.abs(_smooth(v, a)[0][2:] - v[2:])))))
    # Validation, race by race: everything used for race i (cap, weight, level) comes from races before i only, and race i itself is scored uncapped.
    start = max(5, len(raw) // 3); pred, naive = [], []
    for i in range(start, len(raw)):
        past = clipped(raw[:i]); pred.append(_smooth(past, choose(past))[1]); naive.append(float(raw[:i].mean()))
    err = raw[start:] - np.array(pred)
    mae = float(np.mean(np.abs(err))); base = float(np.mean(np.abs(raw[start:] - np.array(naive))))
    spread = float(np.percentile(np.abs(err), 80))
    # Does that range hold? For each scored race, build the range from the errors made before it and see whether the race fell inside.
    inside = [abs(err[j]) <= np.percentile(np.abs(err[:j]), 80) for j in range(3, len(err))]
    cover = float(np.mean(inside)) * 100 if len(inside) >= 4 else None
    x = clipped(raw); alpha = choose(x); fitted, level = _smooth(x, alpha)        # the level for what comes next uses every race so far
    ahead = int(min(12, max(1, float(c.get('ahead', 5)))))
    half = len(x) // 2
    first, last = float(np.median(x[:half])), float(np.median(x[half:]))
    moving = '좁혀지는 중' if abs(last) < abs(first) - 0.03 else '벌어지는 중' if abs(last) > abs(first) + 0.03 else '비슷하게 유지'
    covers = level - spread <= 0 <= level + spread
    chart_rows = [[f"{r['순서'][:10]} {r['경기'][:14]}", round(float(v), 3), round(float(f), 3)] for r, v, f in zip(g.to_dict('records'), raw, fitted)]      # the observed line is the real gap, never the capped one
    table = g.assign(**{'격차(%)': g['격차(%)'].round(3), '추정 수준(%)': np.round(fitted, 3)})
    return {
        'stats': [
            {'label': f'지금 수준 · +면 {A}가 느림', 'value': f'{level:+.2f}%', 'note': f'다음 경기 80% 범위 {level - spread:+.2f} ~ {level + spread:+.2f}%' + (' · 0을 포함: 어느 쪽이 빠를지 알 수 없음' if covers else '')},
            {'label': '격차의 흐름', 'value': moving, 'note': f'앞 절반 중간값 {first:+.2f}% → 뒤 절반 {last:+.2f}%'},
            {'label': '80% 범위가 실제로 맞은 비율', 'value': '잴 수 없음' if cover is None else f'{cover:.0f}%', 'note': f'그 전 경기들의 오차로 만든 범위에 다음 경기가 들어온 비율({len(inside)}경기, 목표 80%)' if cover is not None else '채점한 경기가 너무 적음'},
            {'label': '최근 경기 반영 정도', 'value': f'{alpha:.2f}', 'note': '1에 가까울수록 최근 경기만 봄 · 과거 경기를 가장 잘 맞힌 값으로 정함'},
        ],
        'tables': [{'title': '경기별 격차와 추정 수준', 'columns': list(table.columns), 'rows': table.values.tolist()}],
        'charts': [{'title': f'격차(%)와 추정 수준 · +면 {A}가 느림', 'columns': ['경기', '격차(%)', '추정 수준(%)'], 'rows': chart_rows, 'chart': {'type': 'line', 'x': '경기', 'y': ['격차(%)', '추정 수준(%)']}}],
        'brief': f'오차 {mae:.2f}%p, 그때까지의 평균으로 찍으면 {base:.2f}%p' + (f' · 80% 범위 적중 {cover:.0f}%' if cover is not None else ''),
        'validation': {'label': '직전까지의 경기만 보고 다음 경기 격차 맞히기', 'value': f'평균 오차 {mae:.2f}%p', 'baseline': f'그때까지의 평균으로 찍으면 {base:.2f}%p', 'passed': bool(mae <= base)},
        'assumptions': ['경기별 격차는 짝 비교 페이스 모델과 같은 방법(타이어·연료 조건 통제)', '비정상적으로 큰 격차는 가운데 90% 범위로 눌러서 반영', '다음 경기의 수준은 지금 수준이 이어진다고 봄(상승·하락 추세를 연장하지 않음)', '차트의 추정 수준 선은 전체 기간으로 정한 반영 정도로 과거를 다시 그린 것(그때그때의 예측이 아님). 격차 선과 표는 누르지 않은 실제 값', '검증은 경기마다 그 전 경기들만으로 눌러 줄 범위·반영 정도·수준을 다시 정해 다음 경기를 맞힌 것(채점은 누르지 않은 실제 격차)', f'범위는 바로 다음 한 경기 기준. 그 뒤 {ahead}경기까지도 같은 범위라고 보는 것은 검증하지 않은 가정'],
        'notes': [f'함께 달린 {len(g)}경기 기준', '차량 개발, 규정 변경, 서킷 특성은 반영하지 못함', '범위는 과거 오차의 80%가 들어온 폭', '흐름(좁혀짐·벌어짐)은 앞 절반과 뒤 절반의 중간값을 비교한 것으로, 0.03%p 넘게 달라질 때만 변화로 봄'],
    }
''',
'season': r'''# 시즌 가상 실험 (v0.3 · 학습형).
# 재료: 같은 팀 두 선수가 함께 치른 경기의 점수 차. 이 표에 있는 다른 팀 동료 쌍으로 세 가지를 학습한다.
#   ① 최근 경기에 얼마나 무게를 둘지(반감기)  ② 과거의 우세가 얼마나 이어지는지(이어짐 비율)  ③ 80% 범위의 폭
# 학습은 “그 시점까지의 경기만 보고 다음 8경기의 점수 차를 맞히기”를 여러 시점에서 반복해 오차가 가장 작은 값을 고른다.
# 검증은 시간을 지킨다: 어떤 시점의 예측을 채점할 때는, 그 시점 전에 결과가 다 나온 다른 쌍의 연습 예측만으로 학습한 값을 쓴다.
# 비교 대상 쌍(A·B)은 학습에서 빼고 검증에만 쓴다.
import itertools, math
import numpy as np, pandas as pd

H = 8   # races looked ahead in each practice forecast

COMBOS = list(itertools.product([None, 24, 12, 8, 5], [1, .8, .6, .4, .2, 0]))
MIN_RACES = 10 + H          # a pair needs this many shared races to give even one practice forecast

def _order_key(col):
    """Race order as people mean it: numbers as numbers (1, 2, 10), dates as dates, otherwise the text order."""
    num = pd.to_numeric(col, errors='coerce')
    if num.notna().all(): return num.astype(float)
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter('ignore'); when = pd.to_datetime(col, errors='coerce', utc=True)
    if when.notna().all(): return when.dt.tz_localize(None).astype('int64').astype(float)
    return col.astype(str).rank(method='dense')

def _pairs(df, c):
    per = df.groupby([c['group'], df[c['entity']].astype(str)]).agg(순서=(c['order'], 'first'), 경기=(c['label'], 'first'), 팀=(c['team'], 'first'),
        점수=(c['points'], 'first'), 순위=(c['finish'], 'first')).reset_index()
    per['점수'] = pd.to_numeric(per['점수'], errors='coerce').fillna(0.0); per['순위'] = pd.to_numeric(per['순위'], errors='coerce')
    per['_k'] = _order_key(per['순서']).values
    out = {}
    for (_, team), g in per.groupby([c['group'], '팀']):
        if len(g) != 2: continue
        g = g.sort_values(c['entity']); a, b = g.iloc[0], g.iloc[1]
        out.setdefault((a[c['entity']], b[c['entity']]), []).append((float(a['_k']), str(a['순서']), str(a['경기']), a['점수'], b['점수'], a['순위'], b['순위']))
    return {k: sorted(v, key=lambda r: r[0]) for k, v in out.items()}

def _point(hist, half, carry, races):
    age = np.arange(len(hist))[::-1]
    w = np.ones(len(hist)) if half is None else 0.5 ** (age / half)
    w = w / w.sum(); mean = float((w * hist).sum())
    return carry * mean * races, float(np.sqrt((w * (hist - mean) ** 2).sum())) * math.sqrt(races)

def _practice(pair, diff, keys):
    """Every practice forecast of one pair: made after t races, about the next H. Carries when it was made and when its answer was complete."""
    rows = []
    for t in range(10, len(diff) - H + 1, 2):
        ps = [_point(diff[:t], half, carry, H) for half, carry in COMBOS]
        rows.append({'pair': pair, 'made': keys[t], 'known': keys[t + H - 1], 'act': float(diff[t:t + H].sum()), 'p': np.array([x[0] for x in ps]), 's': np.array([x[1] for x in ps])})
    return rows

def _learn(rows):
    if not rows: return None
    act = np.array([r['act'] for r in rows]); P = np.array([r['p'] for r in rows]); S = np.array([r['s'] for r in rows])
    errs = np.abs(act[:, None] - P).mean(axis=0); j = int(np.argmin(errs))
    ratios = np.abs(act - P[:, j]) / np.maximum(S[:, j], 1e-9)
    return {'j': j, 'half': COMBOS[j][0], 'carry': COMBOS[j][1], 'width': float(np.percentile(ratios, 80)), 'mae': float(errs[j]), 'windows': len(rows)}

def run(df, inputs):
    c = inputs
    missing = [c[k] for k in ('entity', 'group', 'order', 'label', 'points', 'finish', 'team') if c[k] not in df.columns]
    if missing: raise SystemExit('필요한 열이 없습니다: ' + ', '.join(missing))
    A, B = str(c['a']), str(c['b'])
    pairs = _pairs(df, c)
    key = (A, B) if (A, B) in pairs else (B, A) if (B, A) in pairs else None
    if key is None or len(pairs[key]) < 12: raise SystemExit(f'{A}와 {B}가 같은 팀으로 함께 치른 경기가 12번보다 적습니다.')
    sign = 1.0 if key == (A, B) else -1.0
    mine = pairs[key]; diff = sign * np.array([r[3] - r[4] for r in mine])
    others = {k: v for k, v in pairs.items() if k != key and len(v) >= MIN_RACES}
    if len(others) < 3: raise SystemExit(f'학습에 쓸 다른 팀 동료 쌍이 3개보다 적습니다({MIN_RACES}경기 이상 함께 치른 쌍 기준). 모든 팀의 경기 결과가 들어 있는 표가 필요합니다.')
    practice = [r for k, v in others.items() for r in _practice(k, np.array([x[3] - x[4] for x in v]), [x[0] for x in v])]
    model = _learn(practice)          # for the season ahead every finished practice forecast may be used
    if model is None: raise SystemExit('연습 예측을 만들 만큼 긴 기록이 없습니다.')
    # Honest check 1: each practice forecast of another pair, scored with values learned only from OTHER pairs' forecasts whose answers were already complete when it was made.
    NEED = 15
    def learned_before(r): return _learn([q for q in practice if q['pair'] != r['pair'] and q['known'] < r['made']]) if sum(q['pair'] != r['pair'] and q['known'] < r['made'] for q in practice) >= NEED else None
    hit, err, err_zero = [], [], []
    for r in practice:
        m = learned_before(r)
        if m is None: continue
        hit.append(abs(r['act'] - r['p'][m['j']]) <= m['width'] * r['s'][m['j']]); err.append(abs(r['act'] - r['p'][m['j']])); err_zero.append(abs(r['act']))
    # Honest check 2: the pair in question, which the learning never saw, under the same time rule.
    own = []
    for r in _practice(key, diff, [x[0] for x in mine]):
        m = learned_before(r)
        if m is not None: own.append(abs(r['act'] - r['p'][m['j']]) <= m['width'] * r['s'][m['j']])
    checked = len(hit) >= 12
    cover = float(np.mean(hit)) if checked else float('nan')
    races = int(min(30, max(5, float(c.get('races', 24)))))
    centre, spread = _point(diff, model['half'], model['carry'], races)
    lo, hi = centre - model['width'] * spread, centre + model['width'] * spread
    sigma = max(1e-9, model['width'] * spread / 1.2816)
    p_a = 0.5 * (1 + math.erf(centre / sigma / math.sqrt(2)))
    raw = float(diff.mean()) * races
    pts = {1: 25, 2: 18, 3: 15, 4: 12, 5: 10, 6: 8, 7: 6, 8: 4, 9: 2, 10: 1}
    ra = np.array([r[5] if sign > 0 else r[6] for r in mine], dtype=float); rb = np.array([r[6] if sign > 0 else r[5] for r in mine], dtype=float)
    adjacent = np.abs(ra - rb) == 1
    gain = lambda me, other: float(sum(pts.get(int(min(m, o)), 0) - pts.get(int(m), 0) for m, o in zip(me[adjacent], other[adjacent]) if m > o))
    xs = np.linspace(centre - 3 * sigma, centre + 3 * sigma, 25)
    dens = np.exp(-0.5 * ((xs - centre) / sigma) ** 2); dens = dens / dens.sum() * 100
    table = pd.DataFrame([{'순서': r[1], '경기': r[2], f'{A}_점수': r[3] if sign > 0 else r[4], f'{B}_점수': r[4] if sign > 0 else r[3], '점수 차': float(dv)} for r, dv in zip(mine, diff)])
    passed = bool(checked and 0.7 <= cover <= 0.9); stretched = races != H
    centre_text = ('중심값은 ‘차이 없음’으로 찍는 것보다 낫지 않음: 누가 앞설지는 과거 기록으로 거의 못 맞힘' if np.mean(err) >= np.mean(err_zero) else '중심값이 ‘차이 없음’으로 찍는 것보다는 나음') if checked else ''
    range_text = ('범위는 목표(80%) 근처로 맞았음' if passed else '범위가 필요보다 넓게 잡힘(보수적): 실제로 범위를 벗어난 경우는 표시보다 적었음' if cover > 0.9 else '범위가 실제보다 좁음: 아래 범위와 확률을 그대로 믿기 어려움') if checked else '시간 순서를 지켜 채점할 연습 예측이 부족해 범위를 검증하지 못함'
    guess = f' · 가정 계산: {H}경기로 검증한 폭을 {races}경기로 늘림' if stretched else ''
    half_text = '모든 경기를 같은 무게로' if model['half'] is None else f"{model['half']}경기마다 무게가 절반"
    return {
        'stats': [
            {'label': f'다음 시즌 {races}경기에서 {A}가 더 많은 점수를 딸 확률' + (' (가정)' if stretched or not passed else ''), 'value': f'{p_a * 100:.0f}%', 'note': f'{B} {100 - p_a * 100:.0f}%' + (' · 사실상 반반' if 0.4 <= p_a <= 0.6 else '') + guess + ('' if passed else ' · 범위 검증 미달(보수적)' if checked and cover > 0.9 else ' · 범위 검증 미달')},
            {'label': f'예상 점수 차({A}−{B}) 80% 범위', 'value': f'{lo:+.0f} ~ {hi:+.0f}점', 'note': f'중심 {centre:+.0f}점' + (' · 0을 포함: 뒤집힐 수 있음' if lo <= 0 <= hi else '') + guess},
            {'label': '학습한 것 · 과거 우세가 이어지는 정도', 'value': f"{model['carry'] * 100:.0f}%", 'note': f"기록을 그대로 늘리면 {raw:+.0f}점인데 {centre:+.0f}점으로 봄 · {half_text}"},
            {'label': '한쪽을 우선했다면(가정 계산)', 'value': f'{A} +{gain(ra, rb):.0f}점 / {B} +{gain(rb, ra):.0f}점', 'note': f'나란히 들어온 {int(adjacent.sum())}경기에서 순서만 바꿈 · 팀 점수는 그대로 · F1 배점(25·18·15…) 기준'},
        ],
        'tables': [{'title': '함께 치른 경기', 'columns': list(table.columns), 'rows': table.values.tolist()}],
        'charts': [{'title': f'다음 시즌 점수 차({A}−{B})의 가능성 분포', 'columns': ['점수 차', '가능성(%)'], 'rows': [[f'{x:+.0f}', round(float(v), 2)] for x, v in zip(xs, dens)], 'chart': {'type': 'area', 'x': '점수 차', 'y': ['가능성(%)']}}],
        'brief': (f'다른 쌍의 다음 {H}경기에서 적중 {int(sum(hit))}/{len(hit)}회({cover * 100:.0f}%), 목표 70~90%' + (f' · {A}–{B} {int(sum(own))}/{len(own)}회' if own else '') if checked else f'채점할 연습 예측이 {len(hit)}회뿐이라 재지 못함'),
        'validation': {'label': f"학습에 쓰지 않은 쌍으로 다음 {H}경기 점수 차 맞히기(그 시점 전에 끝난 기록만으로 학습) · 80% 범위가 실제로 맞은 비율",
                       'value': (f'{cover * 100:.0f}% ({int(sum(hit))}/{len(hit)}번)' if checked else f'잴 수 없음({len(hit)}번뿐)') + (f' · {A}–{B}는 {int(sum(own))}/{len(own)}번' if own else ''),
                       'baseline': (f"중심값 오차 {np.mean(err):.1f}점, ‘차이 없음’으로 찍으면 {np.mean(err_zero):.1f}점 — {centre_text}. {range_text}" if checked else range_text), 'passed': passed},
        'assumptions': [f"다른 팀 동료 {len(others)}쌍, {model['windows']}번의 연습 예측으로 학습({A}–{B}는 학습에서 제외)", f'범위의 폭은 다음 {H}경기 예측에서 학습·검증했고, {races}경기에는 경기 수의 제곱근에 비례해 넓힘(이 길이의 적중률은 재지 않은 가정)', '연습 예측은 2경기씩 옮겨 가며 만들어 서로 겹침: 채점 횟수만큼 독립된 증거는 아님',
                        '점수 차의 분포를 종 모양으로 보고 확률을 계산', '우선 지정 계산은 나란히 들어온 경기에서 순서만 바꾼 것으로, 다른 차의 반응이나 전략 변화는 넣지 않음'],
        'notes': [f'{A}–{B}가 함께 치른 {len(mine)}경기 사용', '차량 변경·규정 변경·나이·계약 같은 자료 밖 요인은 반영하지 못함', '확률은 “같은 조건이 이어진다면”의 뜻이며 예언이 아님'],
    }
''',
}
def _part(name):
    ns = {}; exec(compile(_PARTS[name], name, 'exec'), ns); return ns['run']

def run(df, inputs):
    c = dict(inputs); has = lambda keys: all(c.get(k) in df.columns for k in keys)
    plan = [('pace', '같은 조건에서의 격차', has(['value', 'compound', 'age', 'lap'])), ('trend', '격차의 흐름', has(['value', 'compound', 'age', 'lap'])), ('season', '시즌 가상 계산', has(['team', 'points', 'finish']))]
    if not any(ok for _, _, ok in plan): raise SystemExit('랩 기록 열(기록·타이어 종류·타이어 사용 랩 수·랩 번호)이나 결과 열(팀·점수·결승 순위) 가운데 한 묶음은 있어야 합니다.')
    got, skipped = {}, []
    for name, label, ok in plan:
        if not ok: skipped.append(f'{label}: 필요한 열이 없어 건너뜀'); continue
        try: got[name] = _part(name)(df, c)
        except SystemExit as e: skipped.append(f'{label}: {e}')
    if not got: raise SystemExit(' / '.join(skipped))
    pick = lambda name, key, idx: [got[name][key][i] for i in idx if name in got and i < len(got[name][key])]
    # Read in this order: what happened so far, where it is heading, what that would mean for a season (an assumption).
    stats = pick('pace', 'stats', [0, 1]) + pick('trend', 'stats', [1, 0]) + pick('season', 'stats', [0, 1, 3])
    tables = pick('trend', 'tables', [0]) or pick('pace', 'tables', [0]); tables += pick('season', 'tables', [0])
    charts = pick('trend', 'charts', [0]) or pick('pace', 'charts', [0]); charts += pick('season', 'charts', [0])
    names = {'pace': '지금까지의 격차', 'trend': '다음 경기 격차', 'season': '시즌 범위'}
    checks = [(names[n], got[n]['validation'], got[n].get('brief', '')) for n in ('pace', 'trend', 'season') if n in got]
    ok = sum(bool(v['passed']) for _, v, _ in checks)
    return {'stats': stats, 'tables': tables, 'charts': charts,
        'validation': {'label': f'검증 {len(checks)}개 중 {ok}개 통과', 'value': ' · '.join(f"{label} {'통과' if v['passed'] else '미달'}" for label, v, _ in checks),
                       'baseline': ' / '.join(f'{label}: {brief}' for label, _, brief in checks if brief)[:300], 'passed': bool(ok == len(checks))},
        'assumptions': (pick('pace', 'assumptions', [0, 1]) + pick('trend', 'assumptions', [3, 4]) + pick('season', 'assumptions', [0, 1, 2, 3]))[:8],
        'notes': (skipped + (['검증 여러 개는 서로 다른 질문에 대한 것: 통과한 개수를 승률이나 종합 정확도로 읽을 수 없음'] if len(checks) > 1 else []) + [f"{label} 검증 미달: {v['label']} — {v['value']}" + (f" · {v['baseline']}" if v.get('baseline') else '') for label, v, _ in checks if not v['passed']] + pick('pace', 'notes', [0, 3]) + pick('trend', 'notes', [0]) + pick('season', 'notes', [0, 1, 2]))[:8]}
