// Second-layer specialists the user can choose from the header. Built-in ones are listed for
// reference (they run from a cell, after approval). Custom ones are folders:
//   lib/specialists/<id>/   shipped with the app (models designed for this product)
//   .data/specialists/<id>/ added on this Mac
// each with specialist.json (name, when to use, inputs) and run.py defining run(df, inputs) → result.
// run.py is executed by the same sandboxed Python as analysis cells (no network, no file writes).
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { CHART_TYPES } from './chart-config.mjs';

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const roots = () => [[path.resolve('lib/specialists'), 'bundled'], [path.resolve('.data/specialists'), 'local']];
const col = (key, label, want) => ({ key, label, type: 'column', want });
const BUILTIN_INPUTS = {
  timestral: [col('timeColumn', '날짜 열', 'date'), col('valueColumn', '값 열(주 단위로 합침)', 'number'),
    { key: 'mode', label: '무엇을 할까', type: 'choice', default: 'backtest', options: [{ value: 'backtest', label: '마지막 4주를 가리고 예측해 실제와 비교' }, { value: 'forecast', label: '다음 4주 예측' }] }],
  anomaly: [col('timeColumn', '날짜 열', 'date'), col('valueColumn', '값 열', 'number')],
  stattest: [col('groupColumn', '그룹 열', 'text'), col('valueColumn', '값 열', 'number')],
  correlation: [{ key: 'columns', label: '함께 볼 숫자 열', type: 'columns', want: 'number' }],
  contribution: [col('timeColumn', '날짜 열', 'date'), col('groupColumn', '구분 열', 'text'), col('valueColumn', '값 열', 'number'), { key: 'weeks', label: '비교할 주 수', type: 'number', default: 4 }],
  changepoint: [col('inputColumn', '날짜 열', 'date'), col('valueColumn', '값 열', 'number')],
  regression: [col('inputColumn', '설명 변수(숫자)', 'number'), col('valueColumn', '결과 변수(숫자)', 'number')],
};
export const BUILTIN = [
  { id: 'timestral', name: 'Timestral 시계열 예측', summary: '주 단위 합계의 다음 4주 예측과 과거 4주 백테스트 (이 Mac 로컬 모델)', ask: 'Timestral로 다음 4주를 예측해 줘' },
  { id: 'anomaly', name: '이상치 탐지', summary: '일·주 단위 추이에서 급등·급락 찾기', ask: '주별 추이에서 이상치를 찾아 줘' },
  { id: 'stattest', name: '통계 검정', summary: '그룹 사이 차이가 우연인지 검정', ask: '그룹별 차이가 통계적으로 유의한지 검정해 줘' },
  { id: 'correlation', name: '상관 분석', summary: '숫자 열들이 함께 움직이는지', ask: '숫자 열들 사이의 상관을 분석해 줘' },
  { id: 'contribution', name: '기여도 분해', summary: '변화가 어느 구분값에서 왔는지', ask: '최근 4주 변화가 어디서 왔는지 기여도를 분해해 줘' },
  { id: 'changepoint', name: '변화점 탐지', summary: '수준이 바뀐 시점 찾기', ask: '일별 추이에서 변화점을 찾아 줘' },
  { id: 'regression', name: '요인 분석 · 단순회귀', summary: '한 변수가 다른 변수와 얼마나 함께 변하는지', ask: '두 숫자 열의 관계를 회귀로 분석해 줘' },
].map(s => ({ ...s, builtin: true, kind: s.id === 'timestral' ? 'model' : 'calc', version: '1', origin: 'builtin', role: s.summary, out: '', check: '', examples: [s.ask], next: [], when: '', needs: '', inputs: BUILTIN_INPUTS[s.id] }));

const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
function validSpec(spec, id) {
  if (!spec || spec.id !== id || !ID.test(id) || !text(spec.name, 60) || !text(spec.summary, 300) || !Array.isArray(spec.inputs) || spec.inputs.length > 16) return null;
  const inputs = [];
  for (const i of spec.inputs) {
    if (!i || !/^[a-z][a-z0-9_]{0,23}$/.test(i.key) || !text(i.label, 60) || !['column', 'columns', 'value', 'number', 'text', 'choice'].includes(i.type) || inputs.some(x => x.key === i.key)) return null;
    inputs.push({ key: i.key, label: i.label, type: i.type, ...(typeof i.group === 'string' && i.group ? { group: i.group.slice(0, 40) } : {}), ...(i.type === 'value' && typeof i.of === 'string' ? { of: i.of } : {}),
      ...(['string', 'number'].includes(typeof i.default) ? { default: i.default } : {}), ...(i.optional === true ? { optional: true } : {}),
      ...(['date', 'number', 'text'].includes(i.want) ? { want: i.want } : {}),
      ...(i.type === 'choice' && Array.isArray(i.options) ? { options: i.options.filter(o => o && text(String(o.value ?? ''), 40) && text(o.label, 80)).slice(0, 8).map(o => ({ value: String(o.value), label: o.label })) } : {}) });
  }
  return { id, name: spec.name, version: text(spec.version, 20) ? spec.version : '0', kind: spec.kind === 'model' ? 'model' : 'calc', summary: spec.summary,
    when: text(spec.when, 300) ? spec.when : '', needs: text(spec.needs, 300) ? spec.needs : '', inputs,
    // The designation: what this specialist is responsible for, the questions that call it, what it returns,
    // how it is checked, and which specialist to look at next.
    role: text(spec.role, 300) ? spec.role : '', out: text(spec.out, 300) ? spec.out : '', check: text(spec.check, 300) ? spec.check : '',
    examples: (Array.isArray(spec.examples) ? spec.examples : []).filter(e => text(e, 120)).slice(0, 5),
    next: (Array.isArray(spec.next) ? spec.next : []).filter(n => ID.test(n)).slice(0, 4), order: Number.isFinite(spec.order) ? spec.order : 99,
    experience: spec.experience === true };
}
export async function customSpecialists() {
  const found = new Map();
  for (const [root, origin] of roots()) {
    let names = []; try { names = await readdir(root); } catch { continue; }
    for (const id of names.filter(n => ID.test(n)).sort()) {
      try {
        const spec = validSpec(JSON.parse(await readFile(path.join(root, id, 'specialist.json'), 'utf8')), id);
        const code = await readFile(path.join(root, id, 'run.py'), 'utf8');
        // The shipped specialists are listed first and keep their ids: a folder added on this Mac cannot quietly stand in for one of them.
        if (spec && code.length <= 60000 && /^def run\(/m.test(code) && !found.has(id)) found.set(id, { ...spec, origin, code });
      } catch {}
    }
  }
  return [...found.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}
// Shown by name in the menus: MadTime (MadDL, the self-trained deep-learning model) only. The other specialists stay as
// parts the chat calls on its own when a request needs them (decided 2026-12-15: fewer names, deep learning in front).
export const SHOWN = new Set(['sequence-forecast']);
export async function listSpecialists() {
  return { builtin: BUILTIN.map(s => ({ ...s, shown: false })), custom: (await customSpecialists()).map(({ code, ...rest }) => ({ ...rest, shown: SHOWN.has(rest.id), lines: code.split('\n').length })) };
}
export async function readSpecialist(id) { return (await customSpecialists()).find(s => s.id === id) ?? null; }

// Experience: what a specialist learned from each run on this Mac (which candidate won on what kind of data).
// Kept in .data/specialist-experience.json and handed back to the specialist on its next run.
const experienceFile = () => path.resolve('.data/specialist-experience.json');
export async function readExperience(id) {
  try { const all = JSON.parse(await readFile(experienceFile(), 'utf8')); return (Array.isArray(all[id]) ? all[id] : []).slice(-200); } catch { return []; }
}
export function validLearned(v) {
  if (!v || typeof v !== 'object' || !['class', 'regress', 'forecast'].includes(v.kind) || !Array.isArray(v.ranking) || v.ranking.length < 2 || v.ranking.length > 10) return null;
  const pair = p => Array.isArray(p) && typeof p[0] === 'string' && p[0].length <= 60 && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  const ranking = v.ranking.map(pair), baseline = pair(v.baseline);
  if (ranking.includes(null) || !baseline) return null;
  const whole = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  return { kind: v.kind, title: line(v.title, 120), ranking, baseline, rows: whole(v.rows), features: whole(v.features), categorical: whole(v.categorical),
    unit: typeof v.unit === 'string' ? v.unit.slice(0, 4) : null, season: whole(v.season), length: whole(v.length), horizon: whole(v.horizon), at: Date.now() };
}
// One write at a time: two specialists finishing together would otherwise read the same file and one entry would be lost.
let experienceQueue = Promise.resolve();
export function addExperience(id, learned, source) {
  const next = experienceQueue.then(() => writeExperience(id, learned, source));
  experienceQueue = next.catch(() => {});
  return next;
}
async function writeExperience(id, learned, source) {
  const item = validLearned(learned); if (!item) return 0;
  const { mkdir, writeFile, rename } = await import('node:fs/promises');
  let all = {}; try { all = JSON.parse(await readFile(experienceFile(), 'utf8')); } catch {}
  const list = [...(Array.isArray(all[id]) ? all[id] : []), { ...item, title: `${line(source, 60)} · ${item.title}` }].slice(-200);
  // The file stays small however many specialists come and go: the 40 most recently used keep their experience.
  const last = v => (Array.isArray(v) && v.length ? v[v.length - 1].at : 0) || 0;
  all = Object.fromEntries(Object.entries(all).filter(([k, v]) => k !== id && ID.test(k) && Array.isArray(v)).sort((a, b) => last(b[1]) - last(a[1])).slice(0, 39));
  await mkdir(path.dirname(experienceFile()), { recursive: true });
  const tmp = `${experienceFile()}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify({ ...all, [id]: list }), { mode: 0o600 }); await rename(tmp, experienceFile());
  return list.length;
}
// The Python step that runs a specialist: its code, then run(df, inputs) → one JSON cell.
export function specialistStep(spec, inputs) {
  return spec.code + '\n\nimport json as _json\n_inputs = _json.loads(' + JSON.stringify(JSON.stringify(inputs)) + ')\n' +
    'result = [{"json": _json.dumps(run(df, _inputs), ensure_ascii=False, default=str)}]\n';
}
const cell = v => typeof v === 'string' ? v.slice(0, 500) : v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : v == null ? null : String(v).slice(0, 500);
const CHARTS = new Set(CHART_TYPES.map(([type]) => type).filter(type => type !== 'none'));
const line = (v, max = 300) => String(v ?? '').slice(0, max);
function table(t) {
  if (!t || !Array.isArray(t.columns) || !t.columns.length || t.columns.length > 40 || !Array.isArray(t.rows)) return null;
  const columns = t.columns.map(c => line(c, 80));
  return { title: line(t.title, 80), columns, rows: t.rows.slice(0, 500).filter(Array.isArray).map(r => columns.map((_, i) => cell(r[i]))) };
}
// What a specialist may return: number cards, tables, charts over small tables, a validation line, assumptions and notes.
export function validOutput(out) {
  if (!out || typeof out !== 'object') return null;
  const list = (v, max) => (Array.isArray(v) ? v : []).slice(0, max);
  const stats = list(out.stats, 12).filter(s => s && s.label != null && s.value != null).map(s => ({ label: line(s.label, 80), value: line(s.value, 60), note: line(s.note, 200) }));
  const tables = list(out.tables, 4).map(table).filter(Boolean);
  const charts = list(out.charts, 4).map(c => { const t = table(c); const k = c?.chart;
    // Only chart kinds the app draws, over columns the table really has.
    return t && k && CHARTS.has(k.type) && t.columns.includes(k.x) && Array.isArray(k.y) && k.y.length && k.y.every(y => t.columns.includes(String(y))) && (k.series === undefined || t.columns.includes(k.series)) ? { ...t, chart: { type: k.type, x: k.x, y: k.y.map(String).slice(0, 12), ...(typeof k.series === 'string' ? { series: k.series } : {}),
      ...(k.colors && typeof k.colors === 'object' ? { colors: Object.fromEntries(Object.entries(k.colors).filter(([n, c]) => t.columns.includes(n) && /^#[0-9a-f]{6}$/i.test(String(c))).slice(0, 12)) } : {}),
      ...(Array.isArray(k.dashed) ? { dashed: k.dashed.map(String).filter(n => t.columns.includes(n)).slice(0, 6) } : {}),
      ...(k.follows && typeof k.follows === 'object' ? { follows: Object.fromEntries(Object.entries(k.follows).filter(([a, b]) => k.y.map(String).includes(a) && k.y.map(String).includes(String(b))).map(([a, b]) => [a, String(b)]).slice(0, 6)) } : {}),
      ...(Array.isArray(k.errors) ? { errors: k.errors.filter(e => e && t.columns.includes(String(e.low)) && t.columns.includes(String(e.high)) && k.y.map(String).includes(String(e.of))).slice(0, 6).map(e => ({ low: String(e.low), high: String(e.high), of: String(e.of) })) } : {}),
      ...(Array.isArray(k.bands) ? { bands: k.bands.filter(b => b && t.columns.includes(String(b.low)) && t.columns.includes(String(b.high)) && k.y.map(String).includes(String(b.of))).slice(0, 6).map(b => ({ low: String(b.low), high: String(b.high), of: String(b.of), label: line(b.label, 60) })) } : {}) } } : null; }).filter(Boolean);
  const v = out.validation;
  const validation = v && v.label != null ? { label: line(v.label, 120), value: line(v.value, 120), baseline: line(v.baseline, 300), passed: v.passed === true ? true : v.passed === false ? false : null } : null;
  if (!stats.length && !tables.length && !charts.length) return null;
  // simple: what the first screen shows — the first `lead` number cards, the first chart and one sentence on trust; the rest waits behind ‘자세히 보기’.
  const s = out.simple, simple = s && typeof s === 'object' && stats.length && s.trust ? { title: line(s.title, 80), lead: Math.min(Math.max(1, Math.round(Number(s.lead)) || 1), 6, stats.length), trust: line(s.trust, 200) } : null;
  return { ...(simple ? { simple } : {}), stats, tables, charts, validation, assumptions: list(out.assumptions, 8).map(a => line(a)), notes: list(out.notes, 8).map(a => line(a)) };
}
