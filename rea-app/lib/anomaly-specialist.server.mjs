// Second layer: the anomaly specialist. A plain robust-statistics engine that
// runs in this process on the user's approval (no model, no network): one date
// column and one value column are summed per day or per Monday-starting week,
// and each point is compared with the median of its neighbours. A point whose
// robust z-score (0.6745 · |x − median| / MAD) exceeds the threshold is flagged.
const DAY = 86_400_000;
export const WINDOW = 7;          // neighbours on each side
export const THRESHOLD = 3.5;     // Iglewicz–Hoaglin cut-off
const MIN_POINTS = 12;

// Real calendar dates between 1900 and 2100 only: placeholders such as
// 9999-12-31 or 0001-01-01 (and impossible dates like 2026-13-45) are skipped.
function dayOf(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? '').trim());
  if (!match) return null;
  const [y, m, d] = [+match[1], +match[2], +match[3]];
  if (y < 1900 || y > 2100) return null;
  const time = Date.UTC(y, m - 1, d), check = new Date(time);
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d ? time : null;
}
const MAX_POINTS = 20000;
const mondayOf = time => time - ((new Date(time).getUTCDay() + 6) % 7) * DAY;
const iso = time => new Date(time).toISOString().slice(0, 10);
const median = values => {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

// Sum per day, or per week when the data is not (mostly) daily.
export function bucketSeries(table, timeColumn, valueColumn, grain = 'auto') {
  const t = table.columns.indexOf(timeColumn), v = table.columns.indexOf(valueColumn);
  if (t < 0 || v < 0 || t === v) throw Object.assign(Error('날짜 열과 값 열을 원본에서 찾을 수 없습니다.'), { user: true });
  const points = [];
  let skipped = 0;
  for (const row of table.rows) {
    const day = dayOf(row[t]);
    const raw = String(row[v] ?? '').trim();
    const value = raw === '' ? null : Number(raw);
    if (day === null || (value !== null && !Number.isFinite(value))) { skipped++; continue; }
    points.push([day, value]);
  }
  if (!points.length) throw Object.assign(Error('날짜와 숫자로 읽을 수 있는 행이 없습니다.'), { user: true });
  const days = new Set(points.map(p => p[0]));
  const span = (Math.max(...days) - Math.min(...days)) / DAY + 1;
  const chosen = grain === 'day' || grain === 'week' ? grain : days.size >= span * 0.5 && span <= 3 * 366 ? 'day' : 'week';
  const step = chosen === 'day' ? DAY : 7 * DAY, key = chosen === 'day' ? d => d : mondayOf;
  const sums = new Map();
  for (const [day, value] of points) {
    const k = key(day);
    if (value === null) { if (!sums.has(k)) sums.set(k, null); continue; }
    sums.set(k, (sums.get(k) ?? 0) + value);
  }
  const keys = [...sums.keys()].sort((a, b) => a - b);
  if ((keys.at(-1) - keys[0]) / step + 1 > MAX_POINTS)
    throw Object.assign(Error(`기간이 너무 깁니다(${chosen === 'day' ? '일' : '주'} 단위 ${Math.round((keys.at(-1) - keys[0]) / step + 1).toLocaleString('ko-KR')}구간). SQL로 기간을 줄여 주세요.`), { user: true });
  const series = [];
  for (let k = keys[0]; k <= keys.at(-1); k += step) series.push({ t: iso(k), value: sums.has(k) ? sums.get(k) : null });
  return { grain: chosen, series, skipped };
}

export function detectAnomalies(series, { window = WINDOW, threshold = THRESHOLD } = {}) {
  const known = series.filter(p => p.value !== null).length;
  if (known < MIN_POINTS) throw Object.assign(Error(`값이 있는 구간이 ${known}개라 이상치를 판단하기엔 짧습니다(최소 ${MIN_POINTS}개).`), { user: true });
  // MAD of the whole series as a floor, so a flat neighbourhood does not make every wiggle an outlier.
  const all = series.filter(p => p.value !== null).map(p => p.value);
  const globalMad = median(all.map(x => Math.abs(x - median(all)))) || 1e-9;
  const out = series.map((p, i) => {
    const near = series.slice(Math.max(0, i - window), i + window + 1).filter((q, j) => q !== p && q.value !== null).map(q => q.value);
    if (p.value === null || near.length < 4) return { ...p, expected: null, low: null, high: null, z: null, anomaly: false };
    const m = median(near);
    const mad = Math.max(median(near.map(x => Math.abs(x - m))), globalMad * 0.5);
    const band = threshold * mad / 0.6745;
    const z = 0.6745 * (p.value - m) / mad;
    // edge: fewer than a full window on one side, so the band there is less certain (not drawn).
    return { ...p, expected: m, low: m - band, high: m + band, z: Math.round(z * 10) / 10, anomaly: Math.abs(z) > threshold,
      edge: i < window || i > series.length - 1 - window };
  });
  const anomalies = out.filter(p => p.anomaly).map(p => ({ t: p.t, value: p.value, expected: p.expected, z: p.z,
    direction: p.value > p.expected ? '높음' : '낮음', diffPct: p.expected ? Math.round((p.value - p.expected) / Math.abs(p.expected) * 1000) / 10 : null }));
  return { points: out, anomalies, window, threshold, total: known };
}

export function runAnomaly(table, { timeColumn, valueColumn, grain = 'auto' }) {
  const started = Date.now();
  const bucketed = bucketSeries(table, timeColumn, valueColumn, grain);
  const found = detectAnomalies(bucketed.series);
  return { kind: 'anomaly', timeColumn, valueColumn, grain: bucketed.grain, skipped: bucketed.skipped, ...found,
    engine: { source: '로컬 통계(이웃 중앙값 · MAD)', device: 'cpu' }, ms: Date.now() - started };
}
