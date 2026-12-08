import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { answerOnce, readFilters, readParams, readRun } from './analysis-agent.server.mjs';

// Evaluation suite of one analysis: questions whose correct answer is known (taken from a
// cell the user checked). Running the suite asks an agent each question again, from scratch,
// and checks that every number of the reference answer appears in the new result.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const AGENTS = new Set(['codex', 'claude', 'antigravity']);
const file = id => path.resolve('.data/ai-runs', id, 'evals.json');
const bad = message => Object.assign(Error(message), { user: true });
const MAX_ITEMS = 40, MAX_RUNS = 20, MAX_NUMBERS = 300;

// Numbers compared at the precision a person reads them: integers exactly, others to 2 decimals
// (a share of 0.4512 and 45.12% are different numbers on purpose: units must match).
export function numbersOf(result) {
  const out = new Set();
  for (const row of result?.rows ?? []) for (const v of row) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
    if (Number.isFinite(n)) out.add(Number.isInteger(n) ? String(n) : n.toFixed(2));
  }
  return [...out];
}
export function compare(expected, result) {
  const got = new Set(numbersOf(result));
  const missing = expected.filter(n => !got.has(n));
  return { matched: expected.length - missing.length, total: expected.length, missing: missing.slice(0, 12), ok: missing.length === 0 && expected.length > 0 };
}
const conditions = async id => JSON.stringify({ params: (await readParams(id)).map(p => [p.name, p.value]).sort(), filters: await readFilters(id) });

export async function readEvals(analysisId) {
  if (!uuid.test(analysisId)) return { items: [], runs: [] };
  try { const d = JSON.parse(await readFile(file(analysisId), 'utf8')); return { items: d.items ?? [], runs: d.runs ?? [] }; }
  catch { return { items: [], runs: [] }; }
}
async function store(analysisId, data) {
  await mkdir(path.dirname(file(analysisId)), { recursive: true });
  const temp = file(analysisId) + '.' + randomUUID() + '.tmp';
  await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
  await rename(temp, file(analysisId));
  return data;
}

export async function addItem(analysisId, { runId, question }) {
  const run = await readRun(analysisId, runId);
  if (!run?.result) throw bad('결과가 있는 셀에서만 평가 항목을 만들 수 있습니다.');
  // A cell written by hand has no real question (its label is ‘(직접 작성한 SQL)’): the user must give one.
  const q = String(question ?? (run.manual ? '' : run.question) ?? '').trim().slice(0, 2000);
  if (!q) throw bad('평가에 쓸 질문을 적어 주세요(직접 작성한 셀은 질문이 없습니다).');
  const expected = numbersOf(run.result);
  if (!expected.length) throw bad('이 셀 결과에는 비교할 숫자가 없습니다.');
  if (expected.length > MAX_NUMBERS) throw bad(`결과 숫자가 ${expected.length}개로 너무 많습니다(${MAX_NUMBERS}개까지). 결과를 줄인 셀로 만들어 주세요.`);
  const data = await readEvals(analysisId);
  if (data.items.length >= MAX_ITEMS) throw bad(`평가 항목은 ${MAX_ITEMS}개까지 둘 수 있습니다.`);
  data.items.push({ id: randomUUID(), question: q, runId, title: run.title, createdAt: Date.now(), expected,
    reference: { columns: run.result.columns, rows: run.result.rows.slice(0, 20) }, conditions: await conditions(analysisId) });
  return store(analysisId, data);
}
export async function removeItem(analysisId, itemId) {
  const data = await readEvals(analysisId);
  data.items = data.items.filter(i => i.id !== itemId);
  return store(analysisId, data);
}

export async function runSuite(analysisId, { agent, model, effort }, emit) {
  if (!AGENTS.has(agent)) throw bad('에이전트를 확인해 주세요.');
  const data = await readEvals(analysisId);
  if (!data.items.length) throw bad('평가 항목이 없습니다. 셀의 ‘평가 항목으로’로 먼저 만들어 주세요.');
  const now = await conditions(analysisId);
  const results = [];
  for (const [i, item] of data.items.entries()) {
    emit?.({ type: 'status', text: `${i + 1}/${data.items.length} · ${item.question.slice(0, 40)}` });
    const started = Date.now();
    let answer;
    try { answer = await answerOnce(analysisId, { question: item.question, agent, model, effort }); }
    catch (error) { answer = { error: error.user ? error.message : String(error.message ?? error).slice(0, 300) }; }
    const score = answer.result ? compare(item.expected, answer.result) : { matched: 0, total: item.expected.length, missing: item.expected.slice(0, 12), ok: false };
    results.push({ itemId: item.id, ...score, error: answer.error ?? null, seconds: Math.round((Date.now() - started) / 1000),
      conditionsChanged: item.conditions !== now, steps: answer.steps ?? [], preview: answer.result ? { columns: answer.result.columns, rows: answer.result.rows.slice(0, 8) } : null });
    emit?.({ type: 'item', result: results.at(-1) });
  }
  const latest = await readEvals(analysisId);   // items may have been edited meanwhile; keep them
  const record = { id: randomUUID(), at: Date.now(), agent, model: model ?? null, effort: effort ?? null, passed: results.filter(r => r.ok).length, total: results.length, results };
  latest.runs = [record, ...latest.runs].slice(0, MAX_RUNS);
  await store(analysisId, latest);
  return record;
}
