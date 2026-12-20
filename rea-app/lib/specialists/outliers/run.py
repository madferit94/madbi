# 다변량 이상치 (MadOdd v0.8). 두 가지 눈으로 본 순위를 합친다:
#   ① 국소 밀도(LOF): 가까운 이웃들에 비해 혼자 떨어져 있는가
#   ② 어긋남: 각 열을 같은 행의 다른 열들로 맞춰 봤을 때 실제 값이 얼마나 벗어나는가(값 하나하나는 평범해도 조합이 이상한 행)
# 정답을 아는 16개 표(값을 일부러 뒤섞은 행은 세 번씩, 실제 드문 사건 4개)에서 이 조합이 우연의 12.2배로 가장 잘 찾았다
# (LOF+마할라노비스 11.0배, 전에 쓰던 아이솔레이션 포레스트 2.1배).
import os
# Inside the app's sandbox extra threads only slow the model down, and the CPU-count probe cannot run.
os.environ.setdefault('OMP_NUM_THREADS', '1'); os.environ.setdefault('LOKY_MAX_CPU_COUNT', '1')
import numpy as np, pandas as pd
from sklearn.linear_model import Ridge
from sklearn.model_selection import cross_val_predict
from sklearn.neighbors import LocalOutlierFactor

def _who(df, used, at):
    """Columns that say which row this is (a date, a name, a number of its own): not among the inputs, and not the same on every row. At most three."""
    names, own = [], None
    for c in df.columns:
        if c in used: continue
        s = df[c].loc[at]
        try: n = s.nunique()
        except TypeError: continue          # a column of lists
        if n < 2 or pd.api.types.is_bool_dtype(s): continue
        if not pd.api.types.is_numeric_dtype(s): names.append((n, c))
        elif own is None and n == len(s) and (s % 1 == 0).all(): own = c          # a whole number of its own on every row (an order or customer number); other numbers are measurements
    if any(n == len(at) for n, _ in names): own = None          # a name already tells every row apart
    keep = {c for _, c in sorted(names, key=lambda t: -t[0])[:2 if own else 3]} | ({own} if own else set())          # the names that tell rows apart best, in the table's own order
    return [c for c in df.columns if c in keep]

def _say(v):
    if isinstance(v, (list, dict)) or pd.isna(v): return ''
    if isinstance(v, pd.Timestamp): return str(v.date()) if v == v.normalize() else str(v)
    if isinstance(v, bool): return str(v)
    return int(v) if isinstance(v, (int, float, np.integer, np.floating)) and v % 1 == 0 else str(v)[:60]

def run(df, inputs):
    cols = [c for c in (inputs.get('features') or []) if c in df.columns]
    X = pd.DataFrame({c: pd.to_numeric(df[c], errors='coerce') for c in cols})
    X = X.loc[:, X.notna().mean() > 0.5]
    if X.shape[1] < 2: raise SystemExit('숫자 열을 2개 이상 골라 주세요.')
    X = X.dropna()
    X = X.loc[:, X.nunique() > 1]
    if X.shape[1] < 2: raise SystemExit('값이 거의 같아 이상한 행을 가릴 수 없습니다(서로 다른 값이 있는 숫자 열이 2개 이상 필요).')
    if len(X) < 50: raise SystemExit(f'값이 모두 있는 행이 {len(X)}개뿐입니다(50행 이상 필요).')
    share = float(min(10.0, max(0.1, float(inputs.get('share') or 1)))) / 100
    total = len(X)
    if len(X) > 10000: X = X.sample(10000, random_state=0).sort_index()          # both methods compare every row with its neighbours: keep the run inside the time limit
    sd = X.std(ddof=0).replace(0, 1.0); Z = ((X - X.mean()) / sd).values
    rank = lambda v: pd.Series(v).rank().values / len(v)
    def look(Zs):
        lof = -LocalOutlierFactor(n_neighbors=min(20, len(Zs) - 1)).fit(Zs).negative_outlier_factor_
        # Each column predicted from the other columns (fitted on other rows): how far is the real value from what its own row suggests?
        res = np.column_stack([Zs[:, j] - cross_val_predict(Ridge(1.0), np.delete(Zs, j, axis=1), Zs[:, j], cv=5) for j in range(Zs.shape[1])])
        spread = np.median(np.abs(res - np.median(res, axis=0)), axis=0) * 1.4826
        return lof, res / np.where(spread > 0, spread, 1.0)
    lof, signed = look(Z); misfit = np.abs(signed); fit = misfit.max(axis=1)
    score = rank(lof) + rank(fit)
    k = max(1, int(round(len(X) * share))); cut = np.sort(score)[-k]; odd = score >= cut
    # Stability: look again at a random 80% of the rows. Do the rows flagged there match the ones flagged in the full table?
    part = np.sort(np.random.default_rng(7).choice(len(Z), int(len(Z) * 0.8), replace=False)); l2, m2 = look(Z[part])
    s2 = rank(l2) + rank(np.abs(m2).max(axis=1)); odd2 = np.zeros(len(Z), bool); odd2[part[np.argsort(-s2)[:max(1, int(round(len(part) * share)))]]] = True
    seen = np.zeros(len(Z), bool); seen[part] = True
    overlap = float((odd & odd2 & seen).sum() / max(1, ((odd | odd2) & seen).sum()))
    rl, rf = rank(lof), rank(fit); cols = list(X.columns)
    def which(i):
        off = cols[int(misfit[i].argmax())]
        if rl[i] >= 1 - 2 * share and rf[i] >= 1 - 2 * share: return f'이웃과 동떨어져 있고, {off} 값이 이 행의 다른 값들과 어울리지 않음'
        return '이웃과 동떨어져 있음(비슷한 행이 드묾)' if rl[i] >= rf[i] else f'{off} 값이 이 행의 다른 값들과 어울리지 않음'
    # Where a value sits in its own column (share of rows at or below it): steadier than a multiple of the spread, which blows up on columns that are mostly zero.
    pct = X.rank(pct=True)
    top = np.argsort(-score)[:min(int(odd.sum()), 100)]
    if not len(top): raise SystemExit('이상으로 볼 행이 없습니다. 행이 모두 비슷하거나 이상 비율이 너무 낮습니다.')
    # The app keeps tables of up to 40 columns: with many inputs the table shows the 32 columns that are off most often
    # (the row number and the reason always stay), so the result never loses its table.
    often = pd.Series(misfit[top].argmax(axis=1)).value_counts(); order = [cols[j] for j in often.index] + [c for c in cols if c not in {cols[j] for j in often.index}]
    who = _who(df, set(inputs.get('features') or []), X.index); room = 36 - len(who)
    shown = order[:room - 4] if len(cols) > room else cols
    rows = []
    named = []
    first = None
    for i in top:
        why = which(i)
        if '어울리지' in why:          # the column named in the reason is the one shown, with the side it is off to
            j = int(misfit[i].argmax()); worst = cols[j]; mark = f"{worst} (같은 행의 다른 값에 비해 {'높음' if signed[i, j] > 0 else '낮음'})"
        else:
            pi = pct.iloc[i]; worst = (pi - 0.5).abs().idxmax(); high = pi[worst] >= 0.5; edge = max(0.1, 100 * (1 - pi[worst] if high else pi[worst]))
            mark = f"{worst} ({'높음, 상위' if high else '낮음, 하위'} {edge:.1f}%)"
        named.append(worst)
        said = [_say(df[c].loc[X.index[i]]) for c in who]
        if first is None: first = ', '.join(f'{c}: {str(v)[:30]}' for c, v in zip(who, said) if v != ''), mark, why
        rows.append([int(X.index[i]) + 1] + said + [round(float(score[i] / 2), 3), why, mark] + [float(X.iloc[i][c]) for c in shown])
    by = pd.Series(named).value_counts()
    return {'stats': [{'label': '이상 후보', 'value': f'{int(odd.sum()):,}행', 'note': f'{len(X):,}행 중 가장 이상한 {share * 100:g}%(비율은 미리 정한 값)' + (f' · 전체 {total:,}행 중 무작위 {len(X):,}행만 봄' if total > len(X) else '')},
                      {'label': '가장 자주 튀는 열', 'value': str(by.index[0]), 'note': ' · '.join(f'{k} {v}개' for k, v in by.head(3).items())},
                      {'label': '가장 이상한 행', 'value': f'{rows[0][0]}번째 행', 'note': ' · '.join(t for t in first if t)}],
        'tables': [{'title': '이상 행(점수가 높은 순)', 'columns': ['행 번호'] + who + ['이상 점수(0~1)', '어떻게 이상한가', '가장 튀는 열'] + list(shown), 'rows': rows}],
        'charts': [{'title': '이상 행에서 가장 튀는 열', 'columns': ['열', '행 수'], 'rows': [[k, int(v)] for k, v in by.items()], 'chart': {'type': 'hbar', 'x': '열', 'y': ['행 수']}}],
        'validation': {'label': '행의 80%만 다시 뽑아 찾아도 같은 행이 나오는가', 'value': f'겹침 {overlap * 100:.0f}%', 'baseline': '60% 이상이면 통과', 'passed': bool(overlap >= 0.6)},
        'assumptions': ['두 가지 순위를 합침: 이웃들에 비해 혼자 떨어져 있는 정도(LOF)와, 각 열을 같은 행의 다른 열들로 맞춰 봤을 때 벗어나는 정도(어긋남)', '정답을 아는 벤치마크 16개 표에서 이 조합은 우연의 12.2배로 찾았음(아이솔레이션 포레스트 2.1배). 표에 따라 1.8배에서 43배까지 차이가 컸음', f'전체의 {share * 100:g}%를 이상으로 본다고 미리 정함(실제 이상 비율을 아는 것은 아님)', '“상위·하위 몇 %”는 그 열에서 이 값이 끝에서 어디쯤인지(작을수록 드문 값)'],
        'notes': ([f'열이 {len(cols)}개라 표에는 자주 어긋난 {len(shown)}개만 실음(계산에는 모두 사용)'] if len(shown) < len(cols) else []) + ['이상하다는 것은 드물다는 뜻이며, 오류나 부정이라는 뜻은 아님', '이상 비율은 미리 정한 값이지 틀릴 확률이 아님. 겹침이 낮으면 뽑힌 행이 우연에 가깝다는 뜻', '행 번호는 분석한 표(셀에서 실행했으면 그 셀의 결과)에서 몇 번째 행인지(1부터)'] + ([f'어느 행인지 알 수 있게 {", ".join(who)} 열을 함께 실음(계산에는 쓰지 않음)'] if who else []) + ['빈 값이 있는 행은 보지 않음']}
