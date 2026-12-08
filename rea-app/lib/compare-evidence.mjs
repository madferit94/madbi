// Links a chat question to one compared metric group ("지난 회차와 비교").
// The numbers and rows come from the comparison engine; this file only shapes
// them into (1) the text sent to the agent and (2) the reference kept with each
// answer so "근거 N건 보기" reopens what that answer was about.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const KINDS = {count:'건수', sum:'합계', ratio:'비율'};
const KIND_LABEL = {added:'추가', modified:'수정', deleted:'삭제'};
export const EVIDENCE_ROWS = 30;      // rows requested from the engine for one question
const ROWS_TEXT_LIMIT = 40000;        // characters of row JSON sent to the agent

const scalar = v => v === null || v === undefined ? 'NULL' : v === '' ? '빈 문자열' : typeof v === 'object' ? JSON.stringify(v) : String(v);
export const groupLabel = group => Object.entries(group ?? {}).map(([k,v])=>k+' = '+scalar(v)).join(' · ');
const filtersLabel = filters => (filters ?? []).map(f=>f.column+' '+({'is true':'참','is false':'거짓','in':'목록에 포함'}[f.op] ?? f.op)+
  (f.op === 'is true' || f.op === 'is false' ? '' : ' '+(Array.isArray(f.value) ? f.value.map(scalar).join(', ') : scalar(f.value)))).join(' 그리고 ') || '모든 행';

function sideText(stat, kind) {
  if (stat?.value == null) return kind === 'ratio' ? `${stat?.numerator ?? 0}/${stat?.denominator ?? 0} (값 없음)` : '값 없음';
  return kind === 'ratio' ? `${stat.numerator}/${stat.denominator} = ${(Number(stat.value)*100).toFixed(2)}%` : String(stat.value);
}
function differenceText(value, kind) {
  if (value == null) return '계산할 수 없음';
  const n = Number(value);
  if (n === 0) return '변동 없음';
  if (kind === 'ratio') return (n < 0 ? '-' : '+')+Math.abs(n*100).toFixed(2)+'%p';
  return (n < 0 ? '' : '+')+String(value);
}
export function refSummary(ref) {
  return `${sideText(ref.before, ref.kind)} → ${sideText(ref.after, ref.kind)} (${differenceText(ref.difference, ref.kind)})`;
}

// Same compared object? A metric name alone is not an identity: the group is part of it.
export const sameTarget = (a, b) => Boolean(a && b) && a.analysisId === b.analysisId && a.metricId === b.metricId &&
  JSON.stringify(a.group ?? {}) === JSON.stringify(b.group ?? {});
// Same object AND same numbers and rows as when the earlier question was sent.
export const sameEvidence = (a, b) => sameTarget(a, b) && JSON.stringify([a.previousRoundId,a.before,a.after,a.difference,a.rowTotal,a.sent,a.keys]) ===
  JSON.stringify([b.previousRoundId,b.before,b.after,b.difference,b.rowTotal,b.sent,b.keys]);

function rowForAgent(row, ratio) {
  const item = {변경:KIND_LABEL[row.kind] ?? row.kind, 행_키:row.key};
  if (ratio) item.분자_조건 = {이전:row.beforeNumerator, 현재:row.afterNumerator};
  if (row.kind === 'modified') item.바뀐_열 = Object.fromEntries((row.changes ?? []).map(c=>[c.column,{이전:c.before, 현재:c.after}]));
  else item.행_값 = row.kind === 'deleted' ? row.before : row.after;
  return item;
}

// evidence: the body of GET /api/analyses/<id>/comparison?view=evidence…
// Returns the stored reference and the block appended to the question.
export function buildEvidence(evidence) {
  const m = evidence.metric, ratio = m.kind === 'ratio';
  let rows = evidence.rows.map(r=>rowForAgent(r, ratio));
  let text = JSON.stringify(rows);
  while (rows.length > 1 && text.length > ROWS_TEXT_LIMIT) { rows = rows.slice(0, -1); text = JSON.stringify(rows); }
  const sent = rows.length, total = evidence.rowTotal;
  const ref = {analysisId:evidence.currentRound.id, previousRoundId:evidence.previousRound.id,
    previousNumber:evidence.previousRound.number ?? null, currentNumber:evidence.currentRound.number ?? null,
    metricId:m.metricId, label:m.label, kind:m.kind, group:m.group ?? {}, before:m.before, after:m.after, difference:m.difference,
    rowTotal:total, sent, keys:evidence.rows.slice(0, sent).map(r=>r.key), at:Date.now()};
  const range = total === 0 ? '전체 0건 (이 그룹에 해당하는 변경 행이 없음)'
    : sent === total ? `전체 ${total}건을 모두 전달함`
    : `전체 ${total}건 중 앞 ${sent}건(1~${sent}번째)만 전달함. 나머지 ${total-sent}건의 내용은 전달하지 않았음`;
  const prompt = [
    '[비교 근거 — MadBI 비교 엔진이 계산한 값, 이 질문을 보낸 시점 기준]',
    `회차: 회차 ${ref.previousNumber ?? '?'} (이전, ${ref.previousRoundId}) → 회차 ${ref.currentNumber ?? '?'} (현재, ${ref.analysisId})`,
    `지표: ${m.label} (종류: ${KINDS[m.kind] ?? m.kind}, ${m.metricId})`,
    `그룹: ${groupLabel(m.group) || '전체(그룹 없음)'}`,
    `${ratio ? '분모 조건' : '집계 조건'}: ${filtersLabel(evidence.filters)}`,
    ...(ratio ? [`분자 조건: ${filtersLabel(evidence.numeratorFilters)}`] : []),
    ...(m.kind === 'sum' ? [`합계 열: ${m.sumColumn}`] : []),
    `이전 값: ${sideText(m.before, m.kind)}`,
    `현재 값: ${sideText(m.after, m.kind)}`,
    `차이: ${differenceText(m.difference, m.kind)}`,
    `영향을 준 행(두 회차 사이에 추가·수정·삭제되어 이 그룹의 값에 들어간 원본 행): ${range}`,
    `행 키 열: ${(evidence.keyColumns ?? []).join(', ')}`,
    `행 목록(JSON): ${text}`,
    '답변 규칙:',
    '1. 수치는 위 값을 그대로 인용한다. 다시 계산해서 다른 값을 만들지 않는다.',
    '2. 전달하지 않은 행의 내용은 추측하지 않는다. 전체 건수와 전달받은 범위를 구분해서 말한다.',
    '3. 자료에 기록된 사실(값, 순서, 결과)로 확인되는 변화까지만 설명한다. 그런 결과가 나온 이유(전술, 의도, 실수 등)는 이 자료로 판단할 수 없다고 분명히 말한다.',
    '4. 앱이 답변 아래에 ‘근거 N건 보기’ 버튼을 붙여 이 행들을 열어 준다. 링크나 버튼을 직접 만들지 않는다.',
    '5. 이후 질문에 새 비교 근거가 붙지 않으면 이 대상에 대한 후속 질문으로 본다.',
  ].join('\n');
  return {ref, prompt};
}

// Follow-up on the same object in the same agent session: the rows were already sent.
export function reminderPrompt(ref) {
  return `[비교 근거 — 직전 질문과 같은 대상] ${ref.label} · ${groupLabel(ref.group) || '전체'} · 회차 ${ref.previousNumber ?? '?'} → 회차 ${ref.currentNumber ?? '?'} · ` +
    `${refSummary(ref)} · 영향을 준 행 ${ref.rowTotal}건(전달 ${ref.sent}건). 앞서 전달한 행 목록과 답변 규칙을 그대로 적용한다.`;
}

const text = (v, max) => typeof v === 'string' && v.length <= max;
const amount = v => v === null || (typeof v === 'number' && Number.isFinite(v)) || text(v, 80);
const whole = v => Number.isSafeInteger(v) && v >= 0;
function flat(value, entries) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const pairs = Object.entries(value);
  if (pairs.length > entries) return null;
  for (const [k,v] of pairs) if (!text(k, 200) || !(v === null || typeof v === 'boolean' || amount(v) || text(v, 500))) return null;
  return Object.fromEntries(pairs);
}
function stat(value) {
  if (!value || typeof value !== 'object' || !amount(value.value ?? null) || !amount(value.numerator ?? null) || !amount(value.denominator ?? null)) return null;
  return {value:value.value ?? null, numerator:value.numerator ?? null, denominator:value.denominator ?? null};
}
// Validates a reference before it is written to the conversation file. Returns a clean copy or null.
export function validRef(value) {
  if (!value || typeof value !== 'object' || !uuid.test(value.analysisId) || !uuid.test(value.previousRoundId) || !uuid.test(value.metricId) ||
      !text(value.label, 200) || !Object.hasOwn(KINDS, value.kind) || !whole(value.rowTotal) || !whole(value.sent) ||
      !amount(value.difference ?? null) || !Array.isArray(value.keys) || value.keys.length > 60) return null;
  const group = flat(value.group ?? {}, 16), before = stat(value.before), after = stat(value.after);
  const keys = value.keys.map(k=>flat(k, 16));
  if (!group || !before || !after || keys.includes(null)) return null;
  const number = v => whole(v) ? v : null;
  return {analysisId:value.analysisId, previousRoundId:value.previousRoundId, previousNumber:number(value.previousNumber), currentNumber:number(value.currentNumber),
    metricId:value.metricId, label:value.label, kind:value.kind, group, before, after, difference:value.difference ?? null,
    rowTotal:value.rowTotal, sent:value.sent, keys, at:Number.isFinite(value.at) ? value.at : null};
}
