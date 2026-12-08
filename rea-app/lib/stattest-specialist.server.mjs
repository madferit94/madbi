// Second layer: the statistical-test specialist. Runs in this process on the
// user's approval (no model, no network) over a cell's full result: one group
// column and one numeric column. Two groups → Welch t-test (+ Mann–Whitney U),
// three or more → one-way ANOVA (+ Kruskal–Wallis). α = 0.05.
export const ALPHA = 0.05;
const MAX_GROUPS = 12;

// ── special functions (Numerical Recipes / Lanczos) ─────────────────────────
function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const v of c) ser += v / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betacf(a, b, x) {
  const EPS = 3e-14, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d; let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function betai(a, b, x) {          // regularized incomplete beta I_x(a, b)
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function gammq(a, x) {             // upper regularized gamma Q(a, x)
  if (x <= 0) return 1;
  const gln = lgamma(a);
  if (x < a + 1) {
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 3e-14) break; }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break;
  }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}
const tTwoSided = (t, df) => betai(df / 2, 0.5, df / (df + t * t));
const fUpper = (f, d1, d2) => f <= 0 ? 1 : betai(d2 / 2, d1 / 2, d2 / (d2 + d1 * f));
const normTwoSided = z => gammq(0.5, z * z / 2);  // = erfc(|z|/√2)
function tCritical(df, alpha = ALPHA) {           // two-sided
  let lo = 0, hi = 1000;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (tTwoSided(mid, df) > alpha) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// ── descriptive helpers ─────────────────────────────────────────────────────
const sum = a => a.reduce((s, v) => s + v, 0);
const mean = a => sum(a) / a.length;
const variance = a => { const m = mean(a); return sum(a.map(v => (v - m) ** 2)) / (a.length - 1); };
const median = a => { const v = [...a].sort((x, y) => x - y), k = v.length >> 1; return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };
function ranks(values) {           // average ranks for ties; returns ranks and tie term Σ(t³ − t)
  const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(values.length); let ties = 0;
  for (let i = 0; i < order.length;) {
    let j = i; while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2 + 1, t = j - i + 1;
    for (let k = i; k <= j; k++) r[order[k][1]] = avg;
    if (t > 1) ties += t ** 3 - t;
    i = j + 1;
  }
  return { r, ties };
}
const round = (v, d = 4) => v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d;

function welch(a, b) {
  const va = variance(a), vb = variance(b), na = a.length, nb = b.length;
  const se = Math.sqrt(va / na + vb / nb), diff = mean(a) - mean(b);
  // Both groups constant: no spread to test against — different means separate perfectly.
  if (se === 0) return { name: 'Welch t-검정', statistic: diff === 0 ? 0 : (diff > 0 ? Infinity : -Infinity), df: na + nb - 2, p: diff === 0 ? 1 : 0,
    diff, ci: [diff, diff], effect: { name: "Cohen's d", value: null }, note: '두 그룹 모두 값이 하나뿐(분산 0)' };
  const t = diff / se, df = (va / na + vb / nb) ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
  const crit = tCritical(df);
  const pooled = Math.sqrt(((na - 1) * va + (nb - 1) * vb) / (na + nb - 2));
  return { name: 'Welch t-검정', statistic: round(t, 3), df: round(df, 1), p: tTwoSided(t, df), diff, ci: [diff - crit * se, diff + crit * se],
    effect: { name: "Cohen's d", value: round(diff / pooled, 2) } };
}
function mannWhitney(a, b) {
  const { r, ties } = ranks([...a, ...b]), na = a.length, nb = b.length, n = na + nb;
  const u = sum(r.slice(0, na)) - na * (na + 1) / 2;
  const mu = na * nb / 2, sigma = Math.sqrt(na * nb / 12 * ((n + 1) - ties / (n * (n - 1))));
  const z = sigma ? (Math.abs(u - mu) - 0.5) / sigma : 0;
  return { name: 'Mann–Whitney U (순위 기반)', statistic: round(u, 1), p: normTwoSided(Math.max(0, z)) };
}
function anova(groups) {
  const all = groups.flat(), grand = mean(all), k = groups.length, n = all.length;
  const ssb = sum(groups.map(g => g.length * (mean(g) - grand) ** 2)), ssw = sum(groups.map(g => sum(g.map(v => (v - mean(g)) ** 2))));
  const f = (ssb / (k - 1)) / (ssw / (n - k));
  return { name: '일원분산분석(ANOVA)', statistic: round(f, 3), df: `${k - 1}, ${n - k}`, p: fUpper(f, k - 1, n - k),
    effect: { name: 'η²', value: round(ssb / (ssb + ssw), 3) } };
}
function kruskal(groups) {
  const { r, ties } = ranks(groups.flat()), n = r.length, k = groups.length;
  let at = 0, h = 0;
  for (const g of groups) { const rs = sum(r.slice(at, at + g.length)); h += rs * rs / g.length; at += g.length; }
  h = 12 / (n * (n + 1)) * h - 3 * (n + 1);
  const correction = 1 - ties / (n ** 3 - n);
  if (correction > 0) h /= correction;
  return { name: 'Kruskal–Wallis (순위 기반)', statistic: round(h, 3), df: k - 1, p: gammq((k - 1) / 2, h / 2) };
}

export function runStatTest(result, { groupColumn, valueColumn }) {
  const started = Date.now();
  const g = result?.columns?.indexOf(groupColumn), v = result?.columns?.indexOf(valueColumn);
  if (!(g >= 0) || !(v >= 0) || g === v) throw Object.assign(Error('셀 결과에서 그룹 열과 값 열을 찾을 수 없습니다.'), { user: true });
  const byGroup = new Map(); let skipped = 0;
  for (const row of result.rows) {
    const value = typeof row[v] === 'number' ? row[v] : Number(row[v]);
    if (row[g] === null || row[g] === undefined || row[v] === null || row[v] === '' || !Number.isFinite(value)) { skipped++; continue; }
    const key = String(row[g]);
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(value);
  }
  const names = [...byGroup.keys()];
  if (names.length < 2) throw Object.assign(Error('비교할 그룹이 2개 이상 있어야 합니다.'), { user: true });
  if (names.length > MAX_GROUPS) throw Object.assign(Error(`그룹이 ${names.length}개라 많습니다(최대 ${MAX_GROUPS}개). SQL에서 비교할 그룹만 남기세요.`), { user: true });
  const small = names.filter(n => byGroup.get(n).length < 3);
  if (small.length) throw Object.assign(Error(`값이 3개 미만인 그룹이 있습니다: ${small.join(', ')}. 행 단위를 더 잘게(예: 주별·일별) 만들어 주세요.`), { user: true });
  const groups = names.map(n => byGroup.get(n));
  const stats = names.map((name, i) => { const a = groups[i];
    return { group: name, n: a.length, mean: round(mean(a), 3), sd: round(Math.sqrt(variance(a)), 3), median: round(median(a), 3) }; });
  const main = groups.length === 2 ? welch(groups[0], groups[1]) : anova(groups);
  const robust = groups.length === 2 ? mannWhitney(groups[0], groups[1]) : kruskal(groups);
  const fix = t => ({ ...t, p: Number.isFinite(t.p) ? Number(t.p.toPrecision(3)) : null, ...(t.diff !== undefined ? { diff: round(t.diff, 3), ci: t.ci.map(x => round(x, 3)) } : {}) });
  return { kind: 'stattest', groupColumn, valueColumn, alpha: ALPHA, groups: stats, test: fix(main), robust: fix(robust),
    significant: main.p < ALPHA, agree: (main.p < ALPHA) === (robust.p < ALPHA), skipped,
    engine: { source: '로컬 통계 검정', device: 'cpu' }, ms: Date.now() - started };
}

// ── Correlation specialist: numeric columns of a cell's result, pairwise
// complete rows, Pearson r (+ p) and Spearman ρ (+ p via the t approximation).
function pearson(a, b) {
  const n = a.length, ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : null;
}
const corrP = (r, n) => r === null || n < 3 ? null : Math.abs(r) >= 1 ? 0 : tTwoSided(r * Math.sqrt((n - 2) / (1 - r * r)), n - 2);
export function runCorrelation(result, { columns } = {}) {
  const started = Date.now();
  const numeric = result.columns.map((c, i) => [c, i]).filter(([, i]) => result.rows.some(r => typeof r[i] === 'number') &&
    result.rows.every(r => r[i] === null || typeof r[i] === 'number'));
  const chosen = (Array.isArray(columns) && columns.length ? numeric.filter(([c]) => columns.includes(c)) : numeric).slice(0, 12);
  if (chosen.length < 2) throw Object.assign(Error('셀 결과에 숫자 열이 2개 이상 있어야 상관을 볼 수 있습니다.'), { user: true });
  const pairs = [];
  for (let x = 0; x < chosen.length; x++) for (let y = x + 1; y < chosen.length; y++) {
    const [cx, ix] = chosen[x], [cy, iy] = chosen[y];
    const rows = result.rows.filter(r => Number.isFinite(r[ix]) && Number.isFinite(r[iy]));
    const a = rows.map(r => r[ix]), b = rows.map(r => r[iy]), n = rows.length;
    if (n < 3) { pairs.push({ x: cx, y: cy, n, pearson: null, pearsonP: null, spearman: null, spearmanP: null }); continue; }
    const pr = pearson(a, b), sr = pearson(ranks(a).r, ranks(b).r);
    pairs.push({ x: cx, y: cy, n, pearson: round(pr, 3), pearsonP: corrP(pr, n) === null ? null : Number(corrP(pr, n).toPrecision(3)),
      spearman: round(sr, 3), spearmanP: corrP(sr, n) === null ? null : Number(corrP(sr, n).toPrecision(3)) });
  }
  const strongest = [...pairs].filter(p => p.pearson !== null).sort((p, q) => Math.abs(q.pearson) - Math.abs(p.pearson));
  return { kind: 'correlation', columns: chosen.map(([c]) => c), pairs, strongest: strongest.slice(0, 10), rows: result.rows.length,
    alpha: ALPHA, engine: { source: '로컬 상관 분석(Pearson·Spearman)', device: 'cpu' }, ms: Date.now() - started };
}
