import { execFile } from 'node:child_process';
import path from 'node:path';

// Second layer: the Timestral time-series specialist, run locally on the
// user's explicit approval. Input is one date column and one value column of
// the saved CSV, summed per Monday-starting week (7-day steps, gaps as null).
export const HORIZON = 4;
const MIN_WEEKS = 64;
const DAY = 86_400_000;

const engineRoot = () => process.env.MADBI_ENGINE_ROOT || path.resolve('../../mad-bi');

function monday(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? '').trim());
  if (!match) return null;
  const time = Date.UTC(+match[1], +match[2] - 1, +match[3]);
  if (Number.isNaN(time)) return null;
  const weekday = (new Date(time).getUTCDay() + 6) % 7;
  return time - weekday * DAY;
}
const iso = time => new Date(time).toISOString().slice(0, 10);

export function weeklySeries(table, timeColumn, valueColumn) {
  const t = table.columns.indexOf(timeColumn), v = table.columns.indexOf(valueColumn);
  if (t < 0 || v < 0 || t === v) throw Object.assign(Error('시간 열과 값 열을 원본에서 찾을 수 없습니다.'), { user: true });
  const sums = new Map();
  let skipped = 0;
  for (const row of table.rows) {
    const week = monday(row[t]);
    const raw = String(row[v] ?? '').trim();
    const value = raw === '' ? null : Number(raw);
    if (week === null || (value !== null && !Number.isFinite(value))) { skipped++; continue; }
    if (value === null) { if (!sums.has(week)) sums.set(week, null); continue; }
    sums.set(week, (sums.get(week) ?? 0) + value);
  }
  const weeks = [...sums.keys()].sort((a, b) => a - b);
  if (!weeks.length) throw Object.assign(Error('날짜와 숫자로 읽을 수 있는 행이 없습니다.'), { user: true });
  const series = [];
  for (let w = weeks[0]; w <= weeks.at(-1); w += 7 * DAY) series.push({ week: iso(w), value: sums.has(w) ? sums.get(w) : null });
  return { series, skipped };
}

function infer(history) {
  const root = engineRoot();
  const document = { format: 'weekly-sales@1', history: history.map(p => ({ week: p.week, value: p.value === null ? null : String(p.value) })) };
  return new Promise((resolve, reject) => {
    const child = execFile(path.join(root, 'forecast_v1/.local/venv/bin/python'),
      ['-I', '-B', path.resolve('lib/timestral-local.py'), root],
      { timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) return reject(Object.assign(Error('Timestral 실행 실패: ' + String(stderr || error.message).trim().split('\n').slice(-2).join(' ')), { user: true }));
        try {
          const out = JSON.parse(stdout);
          if (out.kind !== 'model' || out.future?.length !== HORIZON) throw Error();
          resolve(out);
        } catch { reject(Object.assign(Error('Timestral 결과 형식을 확인할 수 없습니다.'), { user: true })); }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(document));
  });
}

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export async function runTimestral(table, { timeColumn, valueColumn, backtest }) {
  const { series, skipped } = weeklySeries(table, timeColumn, valueColumn);
  const observed = series.filter(p => p.value !== null).length;
  const need = backtest ? MIN_WEEKS + HORIZON : MIN_WEEKS;
  if (series.length < need || observed < 32)
    throw Object.assign(Error(`Timestral은 주간 이력이 최소 ${need}주(값이 있는 주 32개 이상) 필요합니다. 지금은 ${series.length}주입니다.`), { user: true });
  const history = backtest ? series.slice(0, -HORIZON) : series;
  const started = Date.now();
  const model = await infer(history);
  const forecast = model.future.map(p => ({ week: p.week, p10: Number(p.p10), p50: Number(p.p50), p90: Number(p.p90) }));
  const result = { kind: backtest ? 'backtest' : 'forecast', timeColumn, valueColumn, weeks: series.length, skipped,
    cutoff: history.at(-1).week, history: history.slice(-26), forecast, ms: Date.now() - started,
    engine: { source: model.source, revision: model.revision, device: model.device } };
  if (backtest) {
    const actual = series.slice(-HORIZON);
    const naive = history.filter(p => p.value !== null).at(-1).value;
    const rows = actual.map((a, i) => {
      const f = forecast[i];
      return { week: a.week, actual: a.value, p50: round(f.p50), p10: round(f.p10), p90: round(f.p90), naive,
        errorPct: a.value ? round(Math.abs(f.p50 - a.value) / Math.abs(a.value) * 100, 1) : null,
        naivePct: a.value ? round(Math.abs(naive - a.value) / Math.abs(a.value) * 100, 1) : null,
        inside: a.value !== null && a.value >= f.p10 && a.value <= f.p90 };
    });
    const valid = rows.filter(r => r.actual !== null);
    const mean = key => valid.length ? round(valid.reduce((s, r) => s + (r[key] ?? 0), 0) / valid.length, 1) : null;
    result.backtest = { rows, mape: mean('errorPct'), naiveMape: mean('naivePct'),
      mae: valid.length ? round(valid.reduce((s, r) => s + Math.abs(r.p50 - r.actual), 0) / valid.length, 1) : null,
      naiveMae: valid.length ? round(valid.reduce((s, r) => s + Math.abs(r.naive - r.actual), 0) / valid.length, 1) : null,
      coverage: valid.filter(r => r.inside).length, total: valid.length };
    result.actual = actual;
  }
  return result;
}


// ---- MadNext: sequences per subject (races, months …), N steps ahead ----
// Rows are put in order (order column, then the optional second one), values on the same step are added up, each subject
// becomes one plain sequence. lib/timestral-sequence.py chooses among simple methods and Timestral by how they did on the
// past, and returns the shape every slot specialist returns (cards, tables, a chart, a check).
function runSequences(document) {
  const root = engineRoot();
  return new Promise((resolve, reject) => {
    const child = execFile(path.join(root, 'forecast_v1/.local/venv/bin/python'),
      ['-I', '-B', path.resolve('lib/timestral-sequence.py'), root],
      { timeout: 240000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        let out = null; try { out = JSON.parse(stdout); } catch {}
        if (out?.error) return reject(Object.assign(Error(out.error), { user: true }));
        if (error) return reject(Object.assign(Error('예측 실행 실패: ' + String(stderr || error.message).trim().split('\n').slice(-2).join(' ')), { user: true }));
        if (out?.kind !== 'sequence' || !out.output) return reject(Object.assign(Error('예측 결과 형식을 확인할 수 없습니다.'), { user: true }));
        resolve(out.output);
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(document));
  });
}
const orderKey = v => { const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) ? [0, n, ''] : [1, 0, String(v ?? '')]; };
const byOrder = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]);
// "해밀턴=#FFD800, 르클레르=#ED1131" → { 해밀턴: '#ffd800', … }
function colorsOf(text) {
  const out = {};
  for (const part of String(text ?? '').split(/[,;\n]/)) {
    const m = /^\s*(.+?)\s*[=:]\s*(#[0-9a-fA-F]{6})\s*$/.exec(part);
    if (m) out[m[1]] = m[2].toLowerCase();
  }
  return out;
}

export async function sequenceForecast(table, inputs) {
  const at = name => table.columns.indexOf(name);
  const o = at(inputs.order), v = at(inputs.value), g = inputs.group ? at(inputs.group) : -1, o2 = inputs.order2 ? at(inputs.order2) : -1;
  if (o < 0 || v < 0 || o === v) throw Object.assign(Error('순서 열과 값 열을 확인해 주세요.'), { user: true });
  const horizon = Math.round(Number(inputs.ahead));
  if (!(horizon >= 1 && horizon <= 60)) throw Object.assign(Error('몇 회 앞까지는 1~60 사이로 정해 주세요.'), { user: true });
  // Numbers known ahead (the next opponent's strength, a planned promotion …): up to three columns. Rows that come
  // after a subject's last value, with the value left empty and these columns filled, are the coming steps.
  const known = (Array.isArray(inputs.known) ? inputs.known : []).filter(c => at(c) >= 0 && ![o, v, g, o2].includes(at(c))).slice(0, 3);
  const blank = x => x === null || x === undefined || String(x).trim() === '';
  const subjects = new Map(); let skipped = 0;
  for (const row of table.rows) {
    const raw = row[v], value = raw === null || raw === '' ? NaN : Number(raw);
    const coming = !Number.isFinite(value) && blank(raw) && known.length > 0 && known.some(c => !blank(row[at(c)]));
    if ((!Number.isFinite(value) && !coming) || row[o] === null || row[o] === '') { skipped++; continue; }
    const subject = g >= 0 ? String(row[g] ?? '(빈 값)') : inputs.value;
    const label = o2 >= 0 ? `${row[o]} · ${row[o2]}` : String(row[o]);
    const steps = subjects.get(subject) ?? subjects.set(subject, new Map()).get(subject);
    const step = steps.get(label) ?? steps.set(label, { key: [...orderKey(row[o]), ...(o2 >= 0 ? orderKey(row[o2]) : [0, 0, ''])], value: 0, has: false, known: known.map(() => []) }).get(label);
    if (!coming) { step.value += value; step.has = true; }
    known.forEach((c, i) => { if (!blank(row[at(c)])) step.known[i].push(row[at(c)]); });
  }
  // Several rows on one step: a number is averaged, a word is taken from the first row.
  const one = list => !list.length ? null : list.every(x => Number.isFinite(Number(x))) ? list.reduce((a, x) => a + Number(x), 0) / list.length : String(list[0]);
  if (subjects.size > 12) throw Object.assign(Error(`대상이 ${subjects.size}개입니다. 비교할 대상만 남긴 셀을 먼저 만들고(12개까지), 그 셀의 결과로 실행해 주세요.`), { user: true });
  if (!subjects.size) throw Object.assign(Error('순서와 숫자로 읽을 수 있는 행이 없습니다.'), { user: true });
  const cmp = (a, b) => byOrder(a.key.slice(0, 3), b.key.slice(0, 3)) || byOrder(a.key.slice(3), b.key.slice(3));
  const series = {}, labels = {}, past = {}, next = {};
  for (const [subject, steps] of subjects) {
    const all = [...steps.entries()].sort((a, b) => cmp(a[1], b[1]));
    const last = all.findLastIndex(([, s]) => s.has);
    const ordered = all.slice(0, last + 1).filter(([, s]) => s.has).slice(-1024), after = all.slice(last + 1, last + 61);
    skipped += last + 1 - all.slice(0, last + 1).filter(([, s]) => s.has).length;      // empty values in the middle are left out
    if (known.length) {
      past[subject] = Object.fromEntries(known.map((c, i) => [c, ordered.map(([, s]) => one(s.known[i]))]));
      next[subject] = Object.fromEntries(known.map((c, i) => [c, after.map(([, s]) => one(s.known[i]))]));
    }
    if (ordered.length < 16) throw Object.assign(Error(`‘${subject}’의 회차가 ${ordered.length}개입니다. 대상마다 16회 이상이 필요합니다.`), { user: true });
    series[subject] = ordered.map(([, s]) => s.value); labels[subject] = ordered.map(([label]) => label);
  }
  const output = await runSequences({ series, labels, horizon, skipped, value: inputs.value, ...(known.length ? { known: past, known_future: next } : {}) });
  // The user's colours: each subject's actual and expected lines share its colour (the expected one is dashed).
  const colors = colorsOf(inputs.colors);
  const only = Object.keys(series).length === 1 ? Object.keys(series)[0] : null;
  const subjectOf = col => only ?? Object.keys(series).find(n => col === n || col.startsWith(n + ' '));
  for (const figure of output.charts ?? []) {
    const picked = Object.fromEntries((figure.chart?.y ?? []).filter(c => colors[subjectOf(c)]).map(c => [c, colors[subjectOf(c)]]));
    if (Object.keys(picked).length) figure.chart.colors = picked;
  }
  return output;
}
