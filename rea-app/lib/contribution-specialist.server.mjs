// Second layer: the contribution specialist. Plain arithmetic in this process on
// the user's approval (no model, no network): the total of a value column in the
// latest N weeks is compared with the N weeks before, and the change is split by
// the values of one category column. Each group's share of the change is exact:
// the group changes add up to the total change.
const DAY = 86_400_000;
export const TOP = 8;

function dayOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? '').trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (y < 1900 || y > 2100) return null;
  const t = Date.UTC(y, mo - 1, d), c = new Date(t);
  return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === d ? t : null;
}
const iso = t => new Date(t).toISOString().slice(0, 10);
const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
const pct = (delta, base) => base ? round(delta / Math.abs(base) * 100, 1) : null;

// table: rows of [date, group, value] (value already summed per date and group is fine).
export function runContribution(table, { timeColumn, groupColumn, valueColumn, weeks = 4 }) {
  const started = Date.now();
  const t = table.columns.indexOf(timeColumn), g = table.columns.indexOf(groupColumn), v = table.columns.indexOf(valueColumn);
  if (t < 0 || g < 0 || v < 0 || new Set([t, g, v]).size < 3) throw Object.assign(Error('날짜 열·구분 열·값 열을 서로 다르게 골라 주세요.'), { user: true });
  const n = [1, 2, 4, 8, 13, 26, 52].includes(Number(weeks)) ? Number(weeks) : 4;
  const points = []; let skipped = 0;
  for (const row of table.rows) {
    const day = dayOf(row[t]), raw = row[v] === null || row[v] === undefined ? '' : String(row[v]).trim(), value = raw === '' ? null : Number(raw);
    if (day === null || value === null || !Number.isFinite(value)) { skipped++; continue; }
    points.push([day, row[g] === null || row[g] === undefined || row[g] === '' ? '(빈 값)' : String(row[g]), value]);
  }
  if (!points.length) throw Object.assign(Error('날짜와 숫자로 읽을 수 있는 행이 없습니다.'), { user: true });
  const last = Math.max(...points.map(p => p[0])), span = n * 7 * DAY;
  // Later period: the n weeks ending on the last date. Earlier period: the n weeks before that.
  const laterFrom = last - span + DAY, earlierFrom = laterFrom - span;
  const a = new Map(), b = new Map();
  let rowsA = 0, rowsB = 0;
  for (const [day, group, value] of points) {
    if (day >= laterFrom) { b.set(group, (b.get(group) ?? 0) + value); rowsB++; }
    else if (day >= earlierFrom) { a.set(group, (a.get(group) ?? 0) + value); rowsA++; }
  }
  if (!rowsA) throw Object.assign(Error(`비교할 직전 ${n}주(${iso(earlierFrom)} ~ ${iso(laterFrom - DAY)})에 데이터가 없습니다. 비교 기간을 줄여 주세요.`), { user: true });
  const names = [...new Set([...a.keys(), ...b.keys()])];
  if (names.length < 2) throw Object.assign(Error('구분 열의 값이 2가지 이상이어야 나눠 볼 수 있습니다.'), { user: true });
  // Whole numbers of the smallest kept unit (a millionth unless the sums are huge), so a
  // group's change is after − before exactly and the group changes add up to the total
  // change exactly — also for small decimals, where rounding each part separately would not.
  const biggest = Math.max(...names.map(name => Math.max(Math.abs(a.get(name) ?? 0), Math.abs(b.get(name) ?? 0)))) * names.length;
  const unit = [1e6, 1e3, 1].find(u => biggest * u < 4e15) ?? 1;
  const whole = v => Math.round(v * unit), back = v => v / unit;
  const line = (name, bi, ai, extra = {}) => ({ name, before: back(bi), after: back(ai), delta: back(ai - bi), bi, ai, ...extra });
  const parts = names.map(name => line(name, whole(a.get(name) ?? 0), whole(b.get(name) ?? 0)))
    .sort((x, y) => Math.abs(y.ai - y.bi) - Math.abs(x.ai - x.bi));
  const sumA = parts.reduce((t, i) => t + i.bi, 0), sumB = parts.reduce((t, i) => t + i.ai, 0), sumDelta = sumB - sumA;
  const totalA = back(sumA), totalB = back(sumB), totalDelta = back(sumDelta);
  // Many groups: the largest movers, then everything else as one line (so the parts still add up).
  let kept = parts;
  if (parts.length > TOP) {
    const rest = parts.slice(TOP - 1);
    kept = [...parts.slice(0, TOP - 1), line(`그 밖 ${rest.length}개`, rest.reduce((t, i) => t + i.bi, 0), rest.reduce((t, i) => t + i.ai, 0), { rest: rest.length })];
  }
  const items = kept.map(({ bi, ai, ...i }) => ({ ...i, changePct: pct(ai - bi, bi), sharePct: sumDelta ? round((ai - bi) / sumDelta * 100, 1) : null }));
  const all = parts;
  return { kind: 'contribution', timeColumn, groupColumn, valueColumn, weeks: n, groups: all.length,
    earlier: { from: iso(earlierFrom), to: iso(laterFrom - DAY), total: totalA, rows: rowsA },
    later: { from: iso(laterFrom), to: iso(last), total: totalB, rows: rowsB },
    totalDelta, totalChangePct: pct(sumDelta, sumA), items, skipped,
    // Same-direction and opposite-direction movers, for the summary.
    up: items.filter(i => i.delta > 0).length, down: items.filter(i => i.delta < 0).length,
    engine: { source: '로컬 계산(기간 합계 차이의 분해)', device: 'cpu' }, ms: Date.now() - started };
}
