# 세분화(군집). 숫자 열을 표준화한 뒤 k-평균으로 묶는다. 그룹 수를 정하지 않으면 2~8 가운데 묶음이 가장 뚜렷한 수를 고른다.
import os
# Inside the app's sandbox extra threads only slow the model down, and the CPU-count probe cannot run.
os.environ.setdefault('OMP_NUM_THREADS', '1'); os.environ.setdefault('LOKY_MAX_CPU_COUNT', '1')
import numpy as np, pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score, adjusted_rand_score

def run(df, inputs):
    cols = [c for c in (inputs.get('features') or []) if c in df.columns]
    X = pd.DataFrame({c: pd.to_numeric(df[c], errors='coerce') for c in cols})
    X = X.loc[:, X.notna().mean() > 0.5]
    if X.shape[1] < 2: raise SystemExit('숫자 열을 2개 이상 골라 주세요.')
    X = X.dropna()
    X = X.loc[:, X.nunique() > 1]                      # a column with one value cannot separate anything
    if X.shape[1] < 2 or len(X.drop_duplicates()) < 4: raise SystemExit('값이 거의 같아 나눌 그룹이 없습니다(서로 다른 값이 있는 숫자 열이 2개 이상 필요).')
    if len(X) < 30: raise SystemExit(f'값이 모두 있는 행이 {len(X)}개뿐입니다(30행 이상 필요).')
    if len(X) > 8000: X = X.sample(8000, random_state=0)
    sd = X.std(ddof=0).replace(0, 1.0); Z = ((X - X.mean()) / sd).values
    sample = Z if len(Z) <= 1500 else Z[np.random.default_rng(0).choice(len(Z), 1500, replace=False)]
    def quality(k):
        lab = KMeans(k, n_init=3, random_state=0).fit(sample).labels_
        return float(silhouette_score(sample, lab)) if len(set(lab)) > 1 else -1.0
    asked = int(float(inputs.get('k') or 0))
    tried = {k: quality(k) for k in range(2, min(8, len(X) // 10) + 1)} if asked < 2 else {}
    k = asked if asked >= 2 else max(tried, key=tried.get)
    k = int(min(k, 12)); distinct = len(X.drop_duplicates()); wanted = k
    if k > distinct: k = distinct          # there cannot be more groups than different rows
    model = KMeans(k, n_init=5, random_state=0).fit(Z); labels = model.labels_
    k = len(set(labels))                   # what was really formed is what gets reported and checked
    again = KMeans(k, n_init=5, random_state=7).fit(Z).labels_
    # Same rows, other start — and a harder test: learn the groups from a resample of the rows, then see whether all rows land in the same groups.
    pick = np.random.default_rng(3).choice(len(Z), len(Z))
    resampled = float(adjusted_rand_score(labels, KMeans(k, n_init=5, random_state=0).fit(Z[pick]).predict(Z)))
    agree = float(adjusted_rand_score(labels, again)); sharp = quality(k) if asked >= 2 else tried[k]
    sizes = pd.Series(labels).value_counts().sort_values(ascending=False)
    names = {old: f'그룹 {i + 1}' for i, old in enumerate(sizes.index)}
    overall = X.mean()
    profile = []
    for old in sizes.index:
        part = X[labels == old]; z = (part.mean() - overall) / sd
        marks = [f"{c} {'높음' if z[c] > 0 else '낮음'}" for c in z.abs().sort_values(ascending=False).index[:2] if abs(z[c]) > 0.5]
        profile.append([names[old], int(len(part)), round(len(part) / len(X) * 100, 1), ' · '.join(marks) or '평균과 비슷'] + [round(float(part[c].mean()), 4) for c in X.columns])
    return {'stats': [{'label': '찾은 그룹 수', 'value': f'{k}개', 'note': (f'{wanted}개를 요청했지만 만들 수 있는 수로 줄임' if asked >= 2 and k < wanted else '직접 정함') if asked >= 2 else '2~8 가운데 가장 뚜렷한 수'},
                      {'label': '묶음의 뚜렷함', 'value': f'{sharp:.2f}', 'note': '0.5 이상 뚜렷 · 0.25 이하는 억지로 나눈 것일 수 있음'},
                      {'label': '가장 큰 그룹', 'value': f'{profile[0][2]:.0f}%', 'note': profile[0][3]},
                      {'label': '쓴 자료', 'value': f'{len(X):,}행 · {X.shape[1]}열', 'note': '빈 값이 있는 행은 제외'}],
        'tables': [{'title': '그룹별 특징', 'columns': ['그룹', '행 수', '비중(%)', '특징'] + list(X.columns), 'rows': profile}] +
                  ([{'title': '그룹 수별 뚜렷함', 'columns': ['그룹 수', '뚜렷함'], 'rows': [[n, round(v, 3)] for n, v in tried.items()]}] if tried else []),
        'charts': [{'title': '그룹 크기(%)', 'columns': ['그룹', '비중(%)'], 'rows': [[p[0], p[2]] for p in profile], 'chart': {'type': 'donut', 'x': '그룹', 'y': ['비중(%)']}}],
        'validation': {'label': '다시 묶어도 같은 그룹이 나오는가(다른 시작점 · 행을 다시 뽑아서)', 'value': f'일치도 {agree:.2f} · 다시 뽑은 행으로 {resampled:.2f} · 뚜렷함 {sharp:.2f}', 'baseline': '두 일치도 0.7 이상, 뚜렷함 0.25 이상이면 통과', 'passed': bool(agree >= 0.7 and resampled >= 0.7 and sharp >= 0.25)},
        'assumptions': ['각 열을 평균 0, 표준편차 1로 맞춘 뒤 k-평균으로 묶음', '자료가 스스로 나뉘는 모양이 사람이 아는 구분(계절, 등급 등)과 다를 수 있음', '모든 열을 같은 비중으로 봄', '그룹은 자료가 스스로 나뉜 모양이며, 이름과 뜻은 사람이 붙여야 함'],
        'notes': ([f'{wanted}개로 나눠 달라고 했지만 서로 다른 행이 {distinct}가지뿐이라 {k}개로 묶었습니다.'] if k < wanted else []) + ['특징은 전체 평균과 표준편차 0.5 이상 차이 나는 열만 적음', '방법을 평가한 자료: 실제 그룹을 아는 8개 과제에서 그룹 수는 이 방식이 6개를 맞혔고, 실제 그룹과의 일치도는 절반의 과제에서 0.3 이하였음(k-평균·가우시안 혼합·계층 묶기가 비슷)', '열을 바꾸면 그룹이 달라질 수 있음', '검증은 이 표 안에서 그룹이 흔들리지 않는지 본 것으로, 그룹이 “맞다”거나 다른 자료에서도 같다는 뜻은 아님']}
