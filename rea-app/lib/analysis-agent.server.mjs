import {patternPlan,runPattern} from './pattern-specialist.server.mjs';
import { validColors } from './chart-colors.mjs';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { existingConnection } from './analyses.js';
import { sources } from './sources.js';
import { callBridge } from './agent-bridge.server.mjs';
import { describeTable, describeExtra, runSteps, selectAll, PARAM_NAME, TABLE_ALIAS, PASS_LIMIT, sha256 } from './analysis-engine.server.mjs';
// Fingerprint of the rows an interpretation was written for (to tell when a recompute makes it outdated, or current again).
const rowsKey = result => sha256(JSON.stringify(result?.rows ?? null));
import { csvFilePath } from './large-csv.server.mjs';
import { runTimestral } from './timestral-specialist.server.mjs';
import { runAnomaly } from './anomaly-specialist.server.mjs';
import { runStatTest, runCorrelation } from './stattest-specialist.server.mjs';
import { contextFor } from './wiki.server.mjs';
import { runContribution } from './contribution-specialist.server.mjs';
import { dataHealth, healthLines } from './data-health.server.mjs';
import { CHART_TYPES, isDistributionChart, isExtendedChart, numericChartColumns, validExtendedChart } from './chart-config.mjs';
import { isEmptyView, validTableView } from './table-view.mjs';

// Natural language → the chosen agent writes SQL / Python steps → MadBI runs
// them on this Mac → table + chart → the agent explains the actual result.
// Each run is saved as an analysis cell under .data/ai-runs/<analysis>/.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const AGENTS = new Set(['codex', 'claude', 'antigravity']);
const CHARTS = new Set(CHART_TYPES.map(([type]) => type));
const CHART_GUIDE = '순위·긴 항목 이름에는 가로 막대(hbar), 값의 분포에는 히스토그램(histogram), 그룹별 분포 비교에는 상자 그림(box), 구성비의 변화에는 100% 누적 막대(stacked100), 한 시점의 구성비(파이·도넛 요청 포함)에는 도넛(donut), 두 범주를 교차한 값(예: 요일×시간대)에는 열 지도(heatmap), 항목별 증감이 쌓여 합계가 되는 흐름(예: 시작→증가→감소→결과)에는 폭포(waterfall)를 선택한다.';
const noChart = () => ({ type:'none', x:'', y:[] });
const runsDir = id => path.resolve('.data/ai-runs', id);

export async function loadTable(analysisId) {
  if (!uuid.test(analysisId)) return null;
  const db = await existingConnection();
  const found = await db.runAndReadAll(`SELECT source_id, csv_snapshot, csv_file FROM
    (SELECT * FROM analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot, NULL::VARCHAR AS csv_file WHERE FALSE)
    WHERE id = try_cast(? AS UUID)`, [analysisId]);
  const record = found.getRowObjects()[0];
  if (!record) return null;
  if (typeof record.csv_file === 'string') {
    const meta = JSON.parse(record.csv_file);
    return { name: meta.name, sourceId: record.source_id, columns: meta.columns, rows: [], file: csvFilePath(analysisId), rowCount: meta.rows };
  }
  if (typeof record.csv_snapshot === 'string') {
    const { name, columns, rows } = JSON.parse(record.csv_snapshot);
    return { name, sourceId: record.source_id, columns, rows };
  }
  const source = sources.find(item => item.id === record.source_id);
  return source ? { name: source.name, sourceId: source.id, columns: source.columns, rows: source.rows.map(r => r.map(String)) } : null;
}

export async function ask(agent, prompt, options) {
  const response = await callBridge('/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent, prompt, ...options }) });
  if (!response) throw Object.assign(Error('에이전트 연결 통로가 없습니다. MadBI 앱을 다시 열어 주세요.'), { user: true });
  if (!response.ok) throw Object.assign(Error((await response.json().catch(() => null))?.error || '에이전트 요청 실패'), { user: true });
  const text = await response.text();
  let final = null, session = options.session ?? null, error = null, usage = null;
  for (const line of text.split('\n')) {
    let item; try { item = JSON.parse(line); } catch { continue; }
    if (item.type === 'session') session = item.id;
    if (item.type === 'final') { final = item.text; session = item.session ?? session; }
    if (item.type === 'error') error = item.message;
    if (item.type === 'usage') usage = { used: item.used, window: item.window, model: item.model };
  }
  if (final == null) throw Object.assign(Error(error || '에이전트가 답하지 않았습니다.'), { user: true });
  return { text: final, session, usage };
}

// Tutor exchanges live outside the notebook and never enter its calculation pipeline.
const tutorPending = new Set();
export async function tutorHistory(id) {
  if (!uuid.test(id)) throw Error('잘못된 분석 ID입니다.');
  try { return JSON.parse(await readFile(path.resolve('.data/tutor', id + '.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export async function tutorTurn(id, {question, agent, model, effort, revision}) {
  if (!uuid.test(id) || !AGENTS.has(agent) || typeof question !== 'string' || !question.trim() || question.length > 2000)
    throw Error('분석과 에이전트, 질문을 확인해 주세요.');
  if (tutorPending.has(id)) throw Error('이 분석의 튜터가 답변 중입니다.');
  tutorPending.add(id);
  try {
    const turns = await tutorHistory(id);
    if (revision !== turns.length) throw Error('대화가 갱신되었습니다. 튜터 모드를 다시 열어 주세요.');
    const table = await loadTable(id);
    if (!table) throw Error('분석할 표를 찾을 수 없습니다.');
    const prompt = [
      '당신은 한국어 분석 튜터입니다. 학습자가 스스로 분석하도록 존댓말로 도와주세요.',
      '완성 코드나 계산 결과를 주지 말고, 시도를 짧게 짚은 뒤 필요한 힌트 하나와 구체적인 다음 질문 하나를 주세요.',
      '도구를 사용하거나 계산하지 마세요. 대화 속 추측을 검증된 사실로 취급하지 마세요.',
      'MadBI 코드 셀에서는 원본 SQL 테이블 이름이 항상 data, Python DataFrame 이름이 df입니다. 파일명은 코드에서 테이블 이름으로 사용하지 마세요.',
      '원본 파일명과 열: ' + JSON.stringify([table.name, table.columns]).slice(0,8000),
      '학습 목표(첫 요청): ' + (turns[0]?.question ?? question),
      '최근 도움과 미해결 질문: ' + JSON.stringify(turns.slice(-4)),
      '이번 학습자 입력: ' + question.trim()
    ].join('\n');
    const reply = await ask(agent, prompt, {model, effort, mode:agent === 'antigravity' ? 'plan' : 'chat'});
    if (!reply.text?.trim()) throw Error('튜터 답변이 비어 있습니다.');
    turns.push({agent, question:question.trim(), answer:reply.text.trim().slice(0,4000)});
    const dir = path.resolve('.data/tutor');
    await mkdir(dir, {recursive:true});
    const temp = path.join(dir, randomUUID() + '.tmp');
    await writeFile(temp, JSON.stringify(turns));
    await rename(temp, path.join(dir, id + '.json'));
    return turns;
  } finally { tutorPending.delete(id); }
}

function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(body);
}

export function validPlan(plan, columns) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.steps) || plan.steps.length > 6) return null;
  const steps = plan.steps.map(s => ({ language: s?.language, purpose: String(s?.purpose ?? '').slice(0, 200), code: String(s?.code ?? '') }));
  if (steps.some(s => !['sql', 'python'].includes(s.language) || !s.code.trim() || s.code.length > 20000)) return null;
  return finishPlan(plan, steps, validChart(plan.chart), plan.specialist, columns);
}
function validChart(c) {
  if (isExtendedChart(c?.type)) {
    const y = Array.isArray(c.y) ? c.y : typeof c.y === 'string' ? [c.y] : [];
    if (!y.every(name => typeof name === 'string' && name.length > 0) || new Set(y).size !== y.length) return noChart();
    const chart = {type:c.type, x:c.type === 'histogram' ? '' : String(c.x ?? ''), y:y.slice(0,6)};
    if (c.type === 'histogram' && c.bins != null) chart.bins = c.bins;
    if (!isDistributionChart(c.type) && c.series) chart.series = String(c.series);
    if (validColors(c.colors)) chart.colors = validColors(c.colors);
    return validExtendedChart(chart) ? chart : noChart();
  }
  return c && typeof c === 'object' && CHARTS.has(c.type)
    ? { type: c.type, x: String(c.x ?? ''), y: (Array.isArray(c.y) ? c.y : [c.y]).filter(Boolean).map(String).slice(0, 6),
        y2: (Array.isArray(c.y2) ? c.y2 : c.y2 ? [c.y2] : []).filter(Boolean).map(String).slice(0, 2),
        // Long-format results (x, group, value): one series per value of this column.
        ...(typeof c.series === 'string' && c.series ? { series: c.series } : {}),
        ...(validColors(c.colors) ? { colors: validColors(c.colors) } : {}),
        // Scatter: join each series' points in row order (e.g. speed along a lap).
        ...(c.type === 'scatter' && c.connect === true ? { connect: true } : {}),
        // true = axis from zero, false = close-up; unset = bars from zero, lines and points follow close values.
        ...(c.zero === true || c.zero === false ? { zero: c.zero } : {}),
        // A reference line is a fixed number or a result column (its first value), e.g. an average computed in SQL.
        refLines: (Array.isArray(c.refLines) ? c.refLines : [])
          .filter(r => Number.isFinite(Number(r?.value)) || (typeof r?.column === 'string' && r.column))
          .slice(0, 3).map(r => ({ ...(Number.isFinite(Number(r.value)) && r.value !== null && r.value !== '' ? { value: Number(r.value) } : { column: String(r.column) }),
            label: String(r.label ?? '').slice(0, 40) })) }
    : { type: 'none', x: '', y: [] };
}
function chartForResult(chart, result) {
  return isExtendedChart(chart?.type) && result && !validExtendedChart(chart,result) ? noChart() : chart;
}
function finishPlan(plan, steps, chart, s, columns) {
  let specialist = null;
  // A year, a round number or an id is a label: adding it up week by week forecasts nothing.
  const labelLike = name => /(^|[^a-z])(year|yr|season|round|id|key|no|number)([^a-z]|$)|연도|년도|시즌|라운드|번호/i.test(String(name));
  if (s && s.name === 'timestral' && columns.includes(s.time_column) && columns.includes(s.value_column) && !labelLike(s.value_column))
    specialist = { name: 'timestral', timeColumn: s.time_column, valueColumn: s.value_column, mode: s.mode === 'backtest' ? 'backtest' : 'forecast' };
  if (s && s.name === 'anomaly' && columns.includes(s.time_column) && columns.includes(s.value_column))
    specialist = { name: 'anomaly', timeColumn: s.time_column, valueColumn: s.value_column };
  // Statistical tests read the cell's own result, so its columns are checked when it runs.
  if (s && s.name === 'stattest' && typeof s.group_column === 'string' && typeof s.value_column === 'string' && s.group_column && s.value_column)
    specialist = { name: 'stattest', groupColumn: s.group_column.slice(0, 120), valueColumn: s.value_column.slice(0, 120) };
  if (s && s.name === 'correlation') specialist = { name: 'correlation' };
  if (s && s.name === 'contribution' && [s.time_column, s.group_column, s.value_column].every(c => columns.includes(c)) && new Set([s.time_column, s.group_column, s.value_column]).size === 3)
    specialist = { name: 'contribution', timeColumn: s.time_column, groupColumn: s.group_column, valueColumn: s.value_column, weeks: [1, 2, 4, 8, 13, 26, 52].includes(Number(s.weeks)) ? Number(s.weeks) : 4 };
  if (['regression','changepoint'].includes(s?.name) && s.input_column !== s.value_column && [s.input_column,s.value_column].every(c=>columns.includes(c)))
    specialist = {name:s.name,inputColumn:s.input_column,valueColumn:s.value_column};
  if (!steps.length && !specialist) return null;
  return { title: String(plan.title ?? '').slice(0, 80) || '분석', steps, chart, specialist, note: String(plan.note ?? '').slice(0, 400) };
}

function planPrompt(question, description, previous, wiki, params = [], cells = {}, extras = []) {
  const columns = description.columns.map(c => `${c.name} (${c.type}${c.nulls ? `, 빈 값 ${c.nulls}행` : ''}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ');
  return [
    '[MadBI 분석 요청] 너는 데이터 분석가다. 사용자의 요청을 수행할 분석 코드를 작성하면 MadBI가 이 Mac에서 직접 실행한다.',
    '너는 표 전체를 볼 수 없고 표본만 본다. 숫자를 지어내지 말고 코드로 계산하게 하라.',
    `표 이름 data: ${description.rowCount}행. 열: ${columns}`,
    `표본(앞 ${description.sample.rows.length}행): ${JSON.stringify(description.sample)}`,
    ...(description.health?.length ? ['이 표를 올릴 때 앱이 찾은 점검 후보다. 실패·결측 표시와 일치하는 값은 열에 따라 정상 코드일 수 있다. 사용자가 제외 기준을 지정한 경우에만 그 기준에 따라 행을 제외하라. 점검 경고만으로 행을 제외하지 말고 실제 처리 기준과 집계 범위를 note에 적어라.', ...description.health] : []),
    '실행 환경:',
    '- SQL 단계: DuckDB 방언, SELECT 문 하나(WITH 가능). 첫 단계는 data를, 다음 단계는 직전 결과 표 prev를 읽는다. 열 이름에 공백·한글이 있으면 큰따옴표로 감싼다.',
    '- Python 단계: Python 3.11 + numpy(np) + pandas(pd). 입력은 df(pandas DataFrame), rows(행 dict 목록), columns. 출력은 result = DataFrame 또는 [ {열: 값, ...}, ... ]. 원본이 30만 행을 넘으면 먼저 SQL로 줄인 뒤 Python을 쓴다.',
    '- 파일·네트워크 접근은 막혀 있다. 전처리(결측·형변환·필터·파생 열)와 집계를 단계로 나눠도 된다(최대 6단계). 마지막 단계 결과가 표와 차트가 된다.',
    '- 전문 에이전트 timestral: 날짜 열과 숫자 열을 주 단위로 합쳐 다음 4주를 P10/P50/P90으로 예측한다(이력 64주 이상). 예측이나 "과거 4주를 가리고 검증(백테스트)" 요청이면 specialist를 채운다. 실행은 사용자가 승인한 뒤 앱이 한다. 이때 steps에는 주간 추이를 보여 주는 SQL을 넣는다.',
    '- 전문 에이전트 stattest: 셀 결과(마지막 단계 표)의 그룹 열과 숫자 열로 그룹 간 차이를 검정한다(2그룹 Welch t·Mann–Whitney, 3그룹 이상 ANOVA·Kruskal–Wallis, 유의수준 0.05). "차이가 유의한지·통계적으로·검정·A/B" 요청이면 specialist를 채우고, steps는 검정 단위가 한 행이 되도록(예: 채널×주 매출, 그룹당 3행 이상) 만든다. 합계 한 줄로 줄이지 않는다.',
    '- 전문 에이전트 correlation: 셀 결과의 숫자 열들 사이 상관(Pearson·Spearman, p값)을 계산하고 열 지도로 보여 준다. “상관·관계가 있는지·같이 움직이는지” 요청이면 specialist를 채우고, steps는 비교할 숫자 열들이 한 표에 나란히 있게(예: 주별 매출·주문·단가) 만든다.',
    '- 전문 에이전트 anomaly: 날짜 열과 숫자 열을 일/주 단위로 합쳐 이웃 구간 중앙값·MAD로 이상치(급등·급락)를 찾는다. 이상치·튀는 값·급등락 요청이면 specialist를 채운다. 실행은 사용자가 승인한 뒤 앱이 한다. 이때 steps에는 같은 단위의 추이를 보여 주는 SQL을 넣는다.',
    '- 변화점 요청은 specialist에 name: changepoint, input_column: 날짜 열, value_column: 일별 합산할 숫자 열. 요인 분석·회귀 요청은 name: regression, input_column: 숫자 설명 변수 X, value_column: 숫자 결과 변수 Y. 각각 원본 열 이름을 쓴다.',
    '- 전문 에이전트 contribution: 원본의 날짜 열·구분(범주) 열·숫자 열로, 최근 N주 합계가 직전 N주보다 얼마나 변했는지와 그 변화가 구분값별로 얼마씩인지(기여도) 정확히 나눠 폭포 차트로 보여 준다. “왜 올랐나/줄었나·어디서 왔나·무엇이 끌어올렸나·기여도” 요청이면 specialist를 채운다. 이때 steps에는 구분값별 추이를 보여 주는 SQL을 넣는다.',
    ...(wiki ? ['사용자가 MadBI 위키에 저장한 정의·이전 분석(용어와 지표 계산은 이 정의를 따른다):', wiki] : []),
    ...(params.length ? ['분석 파라미터(사용자가 화면에서 바꾼다. 값을 코드에 적지 말고 SQL은 {{이름}}, Python은 params["이름"]으로 쓴다): ' +
      params.map(p => `${p.name}(${p.type}) = ${p.value}${p.label ? ' · ' + p.label : ''}`).join(', ')] : []),
    ...(extras.length ? ['함께 쓸 수 있는 추가 표(SQL에서 이름으로 JOIN 등): ' + extras.map(e =>
      `${e.alias} = ${e.name} (${e.rowCount}행; 열 ${e.columns.map(c => `${c.name} ${c.type}`).join(', ')}${e.sample.rows.length ? `; 표본 ${JSON.stringify(e.sample.rows.slice(0, 3))}` : ''})`).join(' / ')] : []),
    ...(Object.keys(cells).length ? ['앞 셀 결과도 쓸 수 있다(SQL 표 이름, Python은 cells["이름"]): ' +
      Object.entries(cells).map(([name, r]) => `${name}(${r.columns.join(', ')}; ${r.total ?? r.rows.length}행)`).join(' / ')] : []),
    ...(previous ? [`직전 분석: "${previous.title}" — 마지막 코드: ${previous.steps.at(-1)?.code?.slice(0, 600) ?? ''}`] : []),
    '응답은 아래 형식의 JSON 하나만 ```json 코드 블록으로 보낸다:',
    '{"title":"결과를 나타내는 짧은 한국어 제목","steps":[{"language":"sql","purpose":"무엇을 하는지","code":"SELECT ..."}],' +
    '"chart":{"type":"' + [...CHARTS].join('|') + '","x":"항목 열","y":["숫자 열"]},' +
    '"specialist":null,"note":"가정이나 주의할 점 한 문장"}',
    CHART_GUIDE,
    'chart에는 마지막 단계의 결과 열 이름을 쓴다. hbar는 x에 항목, y에 값 열(들)을 넣고 SQL에서 순위를 정렬한다. histogram과 box는 개별 관측값을 한 행씩 반환한다. SQL로 구간별 건수나 사분위를 미리 집계하지 않는다. histogram은 y 한 열만 지정하고 요청에 따라 bins(정수 5~40)를 넣는다. box는 y 한 열과 선택 그룹 x를 지정한다. stacked100은 x별 각 성분의 원래 비음수 값을 반환한다. 비율 환산은 앱이 한다. donut은 x에 항목, y에 양수 값 열 하나를 넣고 항목은 8개 이하가 읽기 좋다(넘으면 앱이 나머지를 기타로 묶는다). heatmap은 (x, series, 값) 긴 형태로 반환하고 x·series에 두 범주 열, y에 값 열 하나를 넣는다. waterfall은 x에 단계, y에 각 단계의 증감값 열 하나를 순서대로 반환한다. 합계 막대는 앱이 붙인다.',
    '결과가 (x, 구분, 값) 긴 형태면 chart.series에 구분 열 이름을 넣고 y에는 값 열 하나를 넣는다(histogram·box·donut·waterfall 제외, heatmap은 필수). 오른쪽 축(y2)은 사용자가 두 값을 한 차트에 함께 그려 달라고 할 때만 쓴다. 단위·크기가 다른 값은 한 차트에 겹치지 말고 하나만 그리거나(나머지는 표·설명으로) 따로 셀을 제안하며, 거의 변하지 않는 값(예: 시즌마다 같은 경기 수)은 차트에 넣지 않는다. 그때 bar·stacked·line·area·scatter의 오른쪽 축은 y2, 기준선은 refLines:[{"column":"결과의 기준값 열","label":"기준선 이름"}]으로 지정한다. 막대의 세로축은 항상 0부터, 선·산점도는 값들이 가까우면 화면이 알아서 값 범위에 맞춘다. 값에 단위가 있으면 차트에 쓰이는 열 이름에 단위를 붙인다(예: 평균_구속_kmh, 매출_만원). 사용자가 0부터 그리라고 하면 chart.zero:true, 차이를 크게 보이라고 하면 chart.zero:false를 넣는다(그 밖에는 넣지 않는다). 사용자가 색을 지정했을 때만 chart.colors에 {"계열 또는 항목 이름":"#rrggbb"}를 넣는다(지정하지 않으면 넣지 않는다).',
    'specialist는 전문 에이전트가 필요 없으면 null, 예측·백테스트 요청이면 {"name":"timestral","time_column":"날짜 열","value_column":"값 열","mode":"backtest 또는 forecast"}, 이상치 요청이면 {"name":"anomaly","time_column":"날짜 열","value_column":"값 열"}, 그룹 차이 검정이면 {"name":"stattest","group_column":"결과의 그룹 열","value_column":"결과의 숫자 열"}, 상관이면 {"name":"correlation"}, 변화의 기여도 분해면 {"name":"contribution","time_column":"날짜 열","group_column":"구분 열","value_column":"값 열","weeks":4} 이다.',
    `사용자 요청: ${question}`,
  ].join('\n');
}

// "다음 질문: a | b | c" on the answer's last line becomes clickable suggestions.
export function splitSuggestions(text) {
  const lines = String(text ?? '').trim().split('\n');
  const at = lines.findLastIndex(line => /^\s*\**\s*다음\s*질문\s*\**\s*[:：]/.test(line));
  if (at < 0) return { answer: lines.join('\n').trim(), suggestions: [] };
  const suggestions = lines[at].replace(/^[^:：]*[:：]\s*/, '').split(/\s*[|｜]\s*/)
    .map(s => s.replace(/^[\s*-]+/, '').replace(/^\d{1,2}[.)]\s+/, '').replace(/^["'“”‘’]+|["'“”‘’*\s]+$/g, '').trim()).filter(s => s.length >= 2).slice(0, 3).map(s => s.slice(0, 80));
  return { answer: lines.filter((_, i) => i !== at).join('\n').trim(), suggestions };
}

// Long results: the first and the last 20 rows, so trends and recent values are both visible.
const preview = result => JSON.stringify({ columns: result.columns,
  rows: result.rows.length > 40 ? [...result.rows.slice(0, 20), '…', ...result.rows.slice(-20)] : result.rows,
  전체행수: result.total ?? result.rows.length, ...(result.truncated ? { 안내: `위 행은 화면용으로 앞 ${result.rows.length}행까지만 받은 것(가운데 생략)이고, 실제 결과는 ${result.total ? result.total + '행' : '그보다 많음'}입니다.` } : {}) });

// When the request is clearly about forecasting but the agent left the
// specialist out, propose it from the table's first date and number columns.
const FORECAST = /예측|forecast|백테스트|backtest|timestral|타임스트랄|미래|다음\s*\d*\s*주/i;
const BACKTEST = /가리|가려|백테스트|backtest|검증|실제\s*(값)?과\s*비교/i;
const CORRELATION = /상관|correlat|관계가\s*있|같이\s*움직/i;
const STATTEST = /유의|검정|통계적|p\s*값|p-?value|t-?test|anova|a\/b|차이가\s*(있는지|의미|진짜)/i;
function inferStatTest(result) {
  const isNum = i => result.rows.length && result.rows.every(r => r[i] === null || typeof r[i] === 'number');
  const isDate = i => result.rows.every(r => r[i] === null || /^\d{4}-\d{2}(-\d{2})?/.test(String(r[i])));
  const kinds = i => new Set(result.rows.map(r => r[i])).size;
  // A group column: text, not dates, 2–12 distinct values (fewest first).
  const candidates = result.columns.map((_, i) => i).filter(i => !isNum(i) && !isDate(i) && kinds(i) >= 2 && kinds(i) <= 12);
  const group = candidates.length ? candidates.sort((a, b) => kinds(a) - kinds(b))[0] : -1;
  const value = result.columns.findIndex((_, i) => i !== group && isNum(i) && !/^(week|date|month|day|year|ym)/i.test(result.columns[i]));
  return group >= 0 && value >= 0 ? { name: 'stattest', groupColumn: result.columns[group], valueColumn: result.columns[value], inferred: true } : null;
}
const CONTRIBUTION = /기여|어디서\s*(왔|나왔|온)|무엇이\s*(끌|올|떨)|왜\s*(올|늘|줄|떨어|감소|증가|급등|급락)|요인별|원인별|분해해/i;
// A date column, a category column with few values and a number column from the source table.
function inferContribution(description, chart) {
  const time = description.columns.find(c => c.type === 'DATE' || c.type === 'TIMESTAMP');
  const numeric = description.columns.filter(c => /^(BIGINT|DOUBLE|INTEGER|DECIMAL|HUGEINT|FLOAT)/.test(c.type));
  const value = numeric.find(c => chart?.y?.includes(c.name)) ?? numeric[0];
  const group = description.columns.find(c => c.type === 'VARCHAR' && c.values?.length >= 2) ?? description.columns.find(c => c.type === 'VARCHAR');
  return time && value && group ? { name: 'contribution', timeColumn: time.name, groupColumn: group.name, valueColumn: value.name, weeks: 4 } : null;
}
const ANOMALY = /이상치|이상\s*값|이상\s*징후|anomal|outlier|급등|급락|튀는|튄\s|비정상/i;
function inferSpecialist(question, description, chart) {
  if (/변화점|변곡점|change.?point/i.test(question)) return patternPlan('changepoint',description);
  if (/회귀|요인 분석|regression/i.test(question)) return patternPlan('regression',description);
  const anomaly = ANOMALY.test(question);
  if (!anomaly && !FORECAST.test(question)) return null;
  const time = description.columns.find(c => c.type === 'DATE' || c.type === 'TIMESTAMP');
  const numeric = description.columns.filter(c => /^(BIGINT|DOUBLE|INTEGER|DECIMAL)/.test(c.type));
  const value = numeric.find(c => chart?.y?.includes(c.name)) ?? numeric[0];
  if (!time || !value) return null;
  return anomaly ? { name: 'anomaly', timeColumn: time.name, valueColumn: value.name, inferred: true }
    : { name: 'timestral', timeColumn: time.name, valueColumn: value.name, mode: BACKTEST.test(question) ? 'backtest' : 'forecast', inferred: true };
}

// The user changes how a cell's result table is shown (no agent call, result untouched).
export async function saveTableView(analysisId, runId, view) {
  const run = await readRun(analysisId, runId);
  if (!run || run.kind === 'note' || !run.result) throw Object.assign(Error('표를 바꿀 셀 결과가 없습니다.'), { user: true });
  const next = validTableView(view);
  if (!next) throw Object.assign(Error('표 도구 설정을 확인해 주세요.'), { user: true });
  if (isEmptyView(next)) delete run.tableView; else run.tableView = next;
  await save(analysisId, run);
  return run;
}

// The user changes a cell's chart on screen (no agent call).
export async function saveChart(analysisId, runId, chart) {
  const run = await readRun(analysisId, runId);
  if (!run || run.kind === 'note' || !run.result) throw Object.assign(Error('차트를 바꿀 셀 결과가 없습니다.'), { user: true });
  const next = validChart(chart);
  const cols = run.result.columns;
  if (isExtendedChart(chart?.type) && (next.type === 'none' || !validExtendedChart(next,run.result)))
    throw Object.assign(Error('이 차트에 사용할 항목·숫자 열 또는 구간 수를 확인해 주세요.'), { user: true });
  if (!isExtendedChart(next.type) && next.type !== 'none' && (!cols.includes(next.x) || !next.y.length || next.y.some(y => !cols.includes(y)) || (next.series && !cols.includes(next.series))))
    throw Object.assign(Error('차트의 열 이름을 확인해 주세요.'), { user: true });
  run.chart = isExtendedChart(next.type) ? next : { ...next, refLines: (next.refLines ?? []).filter(r => r.value !== undefined || cols.includes(r.column)) };
  run.chartEditedAt = Date.now();
  await save(analysisId, run);
  return run;
}

// Colours picked from the legend of a specialist's chart (the chart itself is the specialist's and is not otherwise editable).
export async function saveSpecialistColors(analysisId, runId, index, colors) {
  const run = await readRun(analysisId, runId);
  const figure = Number.isInteger(index) ? run?.specialistResult?.charts?.[index] : null;
  if (!figure?.chart) throw Object.assign(Error('색을 바꿀 차트를 찾을 수 없습니다.'), { user: true });
  const clean = validColors(colors);
  if (clean) figure.chart.colors = clean; else delete figure.chart.colors;
  run.chartEditedAt = Date.now();
  await save(analysisId, run);
  return run;
}

// The user picks a specialist for a cell (no agent call): set up the proposal
// card with column guesses; running still needs the user's approval.
export async function planSpecialist(analysisId, runId, name) {
  const run = await readRun(analysisId, runId);
  const table = await loadTable(analysisId);
  if (!run || !table || run.kind === 'note') throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  let plan = null;
  if (name === 'stattest') {
    plan = run.result ? inferStatTest(run.result) : null;
    if (!plan) throw Object.assign(Error('이 셀 결과에서 그룹(글자) 열과 숫자 열을 찾지 못했습니다. 한 행이 표본 하나가 되도록 셀을 고쳐 주세요.'), { user: true });
  } else if (name === 'correlation') {
    const nums = run.result ? run.result.columns.filter((_, i) => run.result.rows.some(r => typeof r[i] === 'number') && run.result.rows.every(r => r[i] === null || typeof r[i] === 'number')) : [];
    if (nums.length < 2) throw Object.assign(Error('이 셀 결과에 숫자 열이 2개 이상 있어야 상관을 볼 수 있습니다.'), { user: true });
    plan = { name };
  } else if (name === 'changepoint' || name === 'regression') {
    plan = patternPlan(name,await describeTable(table));
    if (!plan) throw Object.assign(Error(name === 'regression' ? '원본에서 숫자 열 두 개를 선택해야 합니다.' : '원본에 날짜 열과 숫자 열이 필요합니다.'),{user:true});
  } else if (name === 'contribution') {
    plan = inferContribution(await describeTable(table), run.chart);
    if (!plan) throw Object.assign(Error('원본에 날짜 열, 구분(글자) 열, 숫자 열이 모두 있어야 기여도를 나눌 수 있습니다.'), { user: true });
  } else if (name === 'anomaly' || name === 'timestral') {
    const description = await describeTable(table);
    const time = description.columns.find(c => c.type === 'DATE' || c.type === 'TIMESTAMP');
    const numeric = description.columns.filter(c => /^(BIGINT|DOUBLE|INTEGER|DECIMAL)/.test(c.type));
    const value = numeric.find(c => run.chart?.y?.includes(c.name)) ?? numeric[0];
    if (!time || !value) throw Object.assign(Error('원본에 날짜 열과 숫자 열이 있어야 합니다.'), { user: true });
    plan = name === 'anomaly' ? { name, timeColumn: time.name, valueColumn: value.name } : { name, timeColumn: time.name, valueColumn: value.name, mode: 'backtest' };
  } else throw Object.assign(Error('전문 에이전트를 확인해 주세요.'), { user: true });
  if (run.specialist?.name !== name) { delete run.specialistResult; delete run.specialistAnswer; }
  run.specialist = { ...plan, chosen: true };
  await save(analysisId, run);
  return run;
}

const codeKey = steps => sha256(JSON.stringify((steps ?? []).map(s => [s.language, s.code])));
async function save(analysisId, run) {
  // An explanation describes the code it was written for; mark it once the code differs.
  if (run.explanation) run.explanation.stale = run.explanation.code !== codeKey(run.steps);
  const dir = runsDir(analysisId);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, run.id + '.json');
  await writeFile(file + '.tmp', JSON.stringify(run), { mode: 0o600 });
  await rename(file + '.tmp', file);
}
// Old notebooks may have none of these files. A round must distinguish an
// absent setting from an unreadable or damaged one before copying the notebook.
async function storedList(analysisId, file, fallback, strict) {
  try {
    const list = JSON.parse(await readFile(path.join(runsDir(analysisId), file), 'utf8'));
    if (!Array.isArray(list)) throw Error(file + '의 목록 형식이 잘못되었습니다.');
    return list;
  } catch (error) {
    if (strict && error.code !== 'ENOENT') throw error;
    return fallback;
  }
}

async function readNotebook(analysisId, strict = false) {
  let names = [];
  try { names = (await readdir(runsDir(analysisId))).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)); }
  catch (error) { if (strict && error.code !== 'ENOENT') throw error; }
  const runs = [];
  for (const name of names) {
    try {
      const run = JSON.parse(await readFile(path.join(runsDir(analysisId), name), 'utf8'));
      if (strict && (!uuid.test(run.id) || name !== run.id + '.json')) throw Error('이전 회차 셀의 ID가 파일과 일치하지 않습니다.');
      runs.push(run);
    } catch (error) { if (strict) throw error; }
  }
  const order = await storedList(analysisId, 'order.json', [], strict);
  const at = new Map(order.map((id, i) => [id, i]));
  runs.sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || a.createdAt - b.createdAt);
  const dashboard = await storedList(analysisId, 'dashboard.json', null, strict);
  const selected = dashboard && new Set(dashboard);
  for (const run of runs) run.onDashboard = selected ? selected.has(run.id) : null;
  return {runs, dashboard};
}

export async function listRuns(analysisId) {
  if (!uuid.test(analysisId)) return [];
  return (await readNotebook(analysisId)).runs;
}
// Deleting moves the cell into trash/ so it can be brought back.
export async function deleteRun(analysisId, runId) {
  if (!uuid.test(analysisId) || !uuid.test(runId)) return false;
  const trash = path.join(runsDir(analysisId), 'trash');
  await mkdir(trash, { recursive: true });
  try { await rename(path.join(runsDir(analysisId), runId + '.json'), path.join(trash, runId + '.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return true;
}
export async function restoreRun(analysisId, runId) {
  if (!uuid.test(analysisId) || !uuid.test(runId)) return null;
  try { await rename(path.join(runsDir(analysisId), 'trash', runId + '.json'), path.join(runsDir(analysisId), runId + '.json')); }
  catch { return null; }
  return readRun(analysisId, runId);
}
// The user renames a cell (no agent call). The question and the code stay as they were.
export async function renameRun(analysisId, runId, title) {
  const text = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > 120) return null;
  const run = await readRun(analysisId, runId);
  if (!run) return null;
  run.title = text; run.titleEditedAt = Date.now();
  await save(analysisId, run);
  return run;
}
// The user's own name for an analysis, kept beside its cells. '' = back to the file name.
export async function readTitle(analysisId) {
  if (!uuid.test(analysisId)) return '';
  try { return String(JSON.parse(await readFile(path.join(runsDir(analysisId), 'title.json'), 'utf8')).title ?? '').slice(0, 80); } catch { return ''; }
}
export async function saveTitle(analysisId, title) {
  if (!uuid.test(analysisId) || typeof title !== 'string') return null;
  const text = title.replace(/\s+/g, ' ').trim();
  if (text.length > 80) return null;
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'title.json'), JSON.stringify({ title: text }), { mode: 0o600 });
  return text;
}
export async function saveOrder(analysisId, ids) {
  if (!uuid.test(analysisId) || !Array.isArray(ids) || ids.length > 500 || !ids.every(id => uuid.test(id))) return false;
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'order.json'), JSON.stringify(ids), { mode: 0o600 });
  return true;
}
export async function readRun(analysisId, runId) {
  if (!uuid.test(analysisId) || !uuid.test(runId)) return null;
  try { return JSON.parse(await readFile(path.join(runsDir(analysisId), runId + '.json'), 'utf8')); } catch { return null; }
}

// Streams progress events to `emit` and returns the saved run.
// What the user allowed to travel with a request (the chat's ‘함께 보내는 정보’). Column names and
// types are always needed to write code; value examples, sample rows and wiki pages are optional.
export function limitShare(description, share) {
  if (share?.sample === false) {
    description.columns = description.columns.map(({ values, ...c }) => c);
    description.sample = { ...description.sample, rows: [] };
    description.health = [];
  }
  return description;
}
const noWiki = { text: '', used: [] };
export async function analyze(analysisId, { question, agent, model, effort, freshSession, share }, emit) {
  if (typeof question !== 'string' || !question.trim() || question.length > 2000 || !AGENTS.has(agent))
    throw Object.assign(Error('질문과 에이전트를 확인해 주세요.'), { user: true });
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const runs = await listRuns(analysisId);
  // Follow-ups continue the agent's session for this analysis unless the user starts a fresh one.
  const previous = freshSession ? null : runs.filter(r => r.agent === agent && r.session && !r.sessionClosed).at(-1);
  const wiki = share?.wiki === false ? noWiki : await contextFor(question, { columns: table.columns }).catch(() => noWiki);
  const description = await describeTable(table);
  description.health = healthLines(await dataHealth(table, analysisId).catch(() => null));
  limitShare(description, share);
  const params = await readParams(analysisId);
  const cells = cellTables(runs, null);
  const extras = await loadExtras(analysisId);
  const extraInfo = [];
  for (const e of extras) { const info = { ...(await describeExtra(e.alias, e.table)), name: e.name };
    if (share?.sample === false) info.sample = { ...info.sample, rows: [] };   // added tables follow the same switch
    extraInfo.push(info); }
  const options = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat',
    ...(previous?.session ? { session: previous.session } : {}) };
  const run = { id: randomUUID(), analysisId, createdAt: Date.now(), question: question.trim(), agent, model: model ?? null,
    sourceId: table.sourceId, rows: description.rowCount, wikiUsed: wiki.used, freshSession: Boolean(freshSession || !previous) };
  const track = reply => { if (reply.usage) run.context = reply.usage; return reply; };

  emit({ type: 'status', text: '에이전트가 분석 코드를 작성하는 중…' });
  if (wiki.used.length) emit({ type: 'status', text: `위키 ${wiki.used.length}개 페이지를 참고해 코드를 작성하는 중…` });
  let reply = track(await ask(agent, planPrompt(run.question, description, previous, wiki.text, params, cells, extraInfo), options));
  let plan;
  try { plan = validPlan(extractJson(reply.text), table.columns); } catch { plan = null; }
  if (!plan) {
    emit({ type: 'status', text: '응답 형식을 다시 요청하는 중…' });
    reply = track(await ask(agent, '응답을 해석할 수 없었다. 앞에서 말한 JSON 형식 하나만 ```json 블록으로 다시 보내라.', { ...options, session: reply.session }));
    try { plan = validPlan(extractJson(reply.text), table.columns); } catch { plan = null; }
    if (!plan) throw Object.assign(Error('에이전트 응답에서 실행할 코드를 찾지 못했습니다.'), { user: true });
  }
  run.session = reply.session;
  if (!plan.specialist) plan.specialist = inferSpecialist(run.question, description, plan.chart);
  emit({ type: 'plan', plan });

  emit({ type: 'status', text: '코드를 이 Mac에서 실행하는 중…' });
  const context = p => ({ params, cells: cellsFor(runs, refsFor(runs, null, p.steps)), extras: extras.map(e => ({ alias: e.alias, table: e.table })) });
  let executed = plan.steps.length ? await runSteps(table, plan.steps, context(plan)) : { outputs: [], final: null };
  const failed = executed.outputs.find(o => !o.ok);
  if (failed) {
    emit({ type: 'status', text: `${failed.index + 1}단계 오류를 에이전트에게 보내 고치는 중…` });
    reply = track(await ask(agent, `${failed.index + 1}단계 실행 오류: ${failed.error}\n오류를 고친 전체 JSON을 같은 형식으로 다시 보내라.`,
      { ...options, session: run.session }));
    run.session = reply.session;
    let fixed; try { fixed = validPlan(extractJson(reply.text), table.columns); } catch { fixed = null; }
    if (fixed) { plan = fixed; emit({ type: 'plan', plan }); executed = await runSteps(table, plan.steps, context(plan)); }
  }
  if (!plan.specialist && STATTEST.test(run.question) && executed.final) plan.specialist = inferStatTest(executed.final);
  if (!plan.specialist && CORRELATION.test(run.question) && executed.final) plan.specialist = { name: 'correlation', inferred: true };
  if (!plan.specialist && CONTRIBUTION.test(run.question)) { const guess = inferContribution(description, plan.chart); if (guess) plan.specialist = { ...guess, inferred: true }; }
  Object.assign(run, { usesParams: usesParams(plan.steps), usesCells: usesCells(plan.steps), cellRefs: refsFor(runs, null, plan.steps),
    title: plan.title, steps: plan.steps, chart: chartForResult(plan.chart,executed.final), specialist: plan.specialist, note: plan.note,
    outputs: executed.outputs.map(({ rows, ...rest }) => rest), result: executed.final });
  emit({ type: 'executed', outputs: executed.outputs.map(({ rows, ...rest }) => rest), result: executed.final });

  if (executed.final) {
    emit({ type: 'status', text: '실행 결과를 해석하는 중…' });
    try {
      const answer = await ask(agent, '방금 코드를 MadBI가 실행한 실제 결과다:\n' + preview(executed.final) +
        (plan.specialist ? `\n전문 에이전트 ‘${{ timestral: 'Timestral 시계열 예측', anomaly: '이상치 탐지', stattest: '통계 검정' }[plan.specialist.name] ?? plan.specialist.name}’(내부 이름은 쓰지 말 것)는 사용자가 승인하면 따로 실행되고 그 결과는 나중에 따로 해석한다. 지금은 위 결과의 모양(추이·규모)만 한국어 2문장으로 짧게 설명하고, 판정·예측은 승인 후 결과에서 나온다고만 덧붙여라. 결과에 없는 숫자는 쓰지 마라. 코드 블록 없이.`
          : `\n이 결과만 근거로 사용자의 요청("${run.question}")에 한국어 3~5문장으로 답하라. 결과에 없는 숫자는 쓰지 마라. 결과 표는 화면에 이미 보이므로 표를 다시 그리지 말고 문장으로만 쓴다. 코드 블록 없이.`) +
        '\n맨 마지막 줄에는 이 데이터로 이어서 해 볼 만한 분석 요청 3개를 "다음 질문: 요청1 | 요청2 | 요청3" 형식으로 붙여라(각 40자 이내, 자연어 요청문).',
        { ...options, session: run.session });
      Object.assign(run, splitSuggestions(answer.text), { answerRows: rowsKey(executed.final) });
      run.session = answer.session;
      track(answer);
    } catch (error) { run.answerError = error.message; }
  }
  // Stopped by the user while the last agent call was running: nothing is saved.
  if (emit.cancelled?.()) throw Object.assign(Error('사용자가 중단했습니다.'), { user: true });
  await save(analysisId, run);
  return run;
}

// Asks an agent the question again and runs its code, without adding a cell or touching any
// agent session of the notebook (a fresh session each time). For the evaluation suite.
export async function answerOnce(analysisId, { question, agent, model, effort }) {
  if (typeof question !== 'string' || !question.trim() || !AGENTS.has(agent)) throw Object.assign(Error('질문과 에이전트를 확인해 주세요.'), { user: true });
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const runs = await listRuns(analysisId);
  const wiki = await contextFor(question, { columns: table.columns }).catch(() => ({ text: '', used: [] }));
  const description = await describeTable(table);
  description.health = healthLines(await dataHealth(table, analysisId).catch(() => null));
  const params = await readParams(analysisId);
  const extras = await loadExtras(analysisId);
  const extraInfo = [];
  for (const e of extras) extraInfo.push({ ...(await describeExtra(e.alias, e.table)), name: e.name });
  const options = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' };
  let reply = await ask(agent, planPrompt(question.trim(), description, null, wiki.text, params, cellTables(runs, null), extraInfo), options);
  let plan; try { plan = validPlan(extractJson(reply.text), table.columns); } catch { plan = null; }
  if (!plan) {
    reply = await ask(agent, '응답을 해석할 수 없었다. 앞에서 말한 JSON 형식 하나만 ```json 블록으로 다시 보내라.', { ...options, session: reply.session });
    try { plan = validPlan(extractJson(reply.text), table.columns); } catch { plan = null; }
    if (!plan) return { error: '에이전트 응답에서 실행할 코드를 찾지 못했습니다.' };
  }
  const context = p => ({ params, cells: cellsFor(runs, refsFor(runs, null, p.steps)), extras: extras.map(e => ({ alias: e.alias, table: e.table })) });
  let executed = plan.steps.length ? await runSteps(table, plan.steps, context(plan)) : { outputs: [], final: null };
  let failed = executed.outputs.find(o => !o.ok);
  if (failed) {
    reply = await ask(agent, `${failed.index + 1}단계 실행 오류: ${failed.error}\n오류를 고친 전체 JSON을 같은 형식으로 다시 보내라.`, { ...options, session: reply.session });
    let fixed; try { fixed = validPlan(extractJson(reply.text), table.columns); } catch { fixed = null; }
    if (fixed) { plan = fixed; executed = await runSteps(table, plan.steps, context(plan)); failed = executed.outputs.find(o => !o.ok); }
  }
  return { title: plan.title, steps: plan.steps, result: executed.final, error: failed ? `${failed.index + 1}단계 실행 실패: ${failed.error}` : null };
}

export async function rerun(analysisId, runId, steps) {
  const run = await readRun(analysisId, runId);
  const table = await cellTable(analysisId);
  if (!run || !table) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  const plan = validPlan({ ...run, steps, specialist: null }, table.columns);
  if (!plan) throw Object.assign(Error('코드 형식을 확인해 주세요.'), { user: true });
  const runs = await listRuns(analysisId), refs = refsFor(runs, run, plan.steps);
  const executed = await runSteps(table, plan.steps, { params: await readParams(analysisId), cells: cellsFor(runs, refs),
    extras: (await loadExtras(analysisId)).map(e => ({ alias: e.alias, table: e.table })) });
  Object.assign(run, { cellRefs: refs, steps: plan.steps, outputs: executed.outputs.map(({ rows, ...rest }) => rest), result: executed.final,
    editedAt: Date.now(), answerStale: 'edit', ...(['stattest', 'correlation'].includes(run.specialistResult?.kind) ? { specialistStale: true } : {}) });
  await save(analysisId, run);
  return run;
}

// The cell's full result (up to PASS_LIMIT rows) for a CSV file: the saved
// result keeps only the first rows shown on screen.
export async function fullResult(analysisId, runId) {
  const run = await readRun(analysisId, runId);
  const table = await cellTable(analysisId);
  if (!run?.steps?.length || !table) return null;
  const runs = await listRuns(analysisId);
  const executed = await runSteps(table, run.steps, { params: await readParams(analysisId), cells: cellsFor(runs, refsFor(runs, run, run.steps)),
    extras: (await loadExtras(analysisId)).map(e => ({ alias: e.alias, table: e.table })), finalLimit: PASS_LIMIT });
  return executed.final;
}

export async function runSpecialist(analysisId, runId, { name, inputColumn, timeColumn, valueColumn, groupColumn, mode, weeks }) {
  const run = await readRun(analysisId, runId);
  const table = await cellTable(analysisId);
  if (!run || !table) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  if (['changepoint','regression'].includes(name)) {
    const result = await runPattern(table,name,inputColumn,valueColumn);
    run.specialist = {name,inputColumn,valueColumn,approvedAt:Date.now()};
    run.specialistResult = result;
    const {points,...facts} = result;
    try {
      const reply = await ask(run.agent,'MadBI에서 로컬 계산한 '+(name === 'regression' ? '단순 선형회귀' : '일별 합계의 단일 평균 변화점 후보')+
        ' 결과입니다. 이 숫자만 사용해 한국어로 두 문장으로 해석하세요. 인과관계 또는 변화의 원인을 단정하지 마세요. '+JSON.stringify(facts),
        {model:run.model ?? undefined,mode:run.agent==='antigravity' ? 'plan' : 'chat'});
      run.specialistAnswer = reply.text;
    } catch { run.specialistAnswer = null; }
    await save(analysisId,run);
    return run;
  }
  if ((name ?? run.specialist?.name) === 'stattest') return runStatTestSpecialist(analysisId, run, { groupColumn, valueColumn });
  if ((name ?? run.specialist?.name) === 'correlation') return runCorrelationSpecialist(analysisId, run);
  if ((name ?? run.specialist?.name) === 'contribution') return runContributionSpecialist(analysisId, run, table, { timeColumn, groupColumn, valueColumn, weeks });
  const q = name => '"' + String(name).replaceAll('"', '""') + '"';
  // Read through the typed table so 2026.11.01 / 12,000 style values arrive normalised.
  const input = table.columns.includes(timeColumn) && table.columns.includes(valueColumn)
    ? await selectAll(table, `SELECT CAST(${q(timeColumn)} AS VARCHAR) AS ${q(timeColumn)}, CAST(${q(valueColumn)} AS VARCHAR) AS ${q(valueColumn)} FROM data`)
    : table;
  if ((name ?? run.specialist?.name) === 'anomaly') return runAnomalySpecialist(analysisId, run, input, { timeColumn, valueColumn });
  run.specialistResult = await runTimestral(input, { timeColumn, valueColumn, backtest: mode === 'backtest' });
  run.specialist = { name: 'timestral', timeColumn, valueColumn, mode: mode === 'backtest' ? 'backtest' : 'forecast', approvedAt: Date.now() };
  // The generalist reads the specialist's actual output back to the user.
  const r = run.specialistResult;
  const facts = r.backtest
    ? { 종류: '백테스트(마지막 4주를 가리고 예측)', 주별: r.backtest.rows, 평균오차퍼센트: r.backtest.mape, MAE: r.backtest.mae,
        구간적중: `${r.backtest.coverage}/${r.backtest.total}`, 기준_지난주값_평균오차퍼센트: r.backtest.naiveMape, 기준_MAE: r.backtest.naiveMae }
    : { 종류: '다음 4주 예측', 컷오프: r.cutoff, 예측: r.forecast };
  try {
    const answer = await ask(run.agent, `전문 에이전트 Timestral(${r.engine.source})을 사용자가 승인해 이 Mac에서 실행한 실제 결과다:\n` +
      JSON.stringify(facts) + '\n이 숫자만 근거로 한국어 3~4문장으로 설명하라. 기준보다 나은지/못한지, 구간 적중, 경향(과소·과대 예측)을 말하고, 4주는 짧은 기간이라 참고용임을 덧붙여라.',
      { ...(run.model ? { model: run.model } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat', ...(run.session ? { session: run.session } : {}) });
    run.specialistAnswer = splitSuggestions(answer.text).answer;
    run.session = answer.session;
    if (answer.usage) run.context = answer.usage;
  } catch (error) { run.specialistAnswer = null; }
  await save(analysisId, run);
  return run;
}

async function runCorrelationSpecialist(analysisId, run) {
  const full = await fullResult(analysisId, run.id);
  if (!full) throw Object.assign(Error('셀 결과를 다시 계산하지 못했습니다.'), { user: true });
  if (full.truncated) throw Object.assign(Error(`셀 결과가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘어 일부만으로 계산하게 됩니다. SQL로 먼저 집계하거나 행을 줄여 주세요.`), { user: true });
  const r = runCorrelation(full);
  run.specialistResult = r;
  run.specialist = { name: 'correlation', approvedAt: Date.now() };
  run.specialistStale = false;
  try {
    const answer = await ask(run.agent, `상관 분석 전문 에이전트(${r.engine.source})를 사용자가 승인해 이 Mac에서 실행한 실제 결과다:\n` +
      JSON.stringify({ 열: r.columns, 행수: r.rows, 강한순: r.strongest }) +
      '\n이 숫자만 근거로 한국어 3~4문장으로 설명하라. 가장 강한 관계 2~3개(방향·크기·p값), Pearson과 Spearman이 크게 다르면 그 의미(이상치·비선형), 상관은 인과가 아니며 같은 시간 추세를 공유하면 높게 나올 수 있다는 점을 말하라.',
      { ...(run.model ? { model: run.model } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat', ...(run.session ? { session: run.session } : {}) });
    run.specialistAnswer = splitSuggestions(answer.text).answer;
    run.session = answer.session;
    if (answer.usage) run.context = answer.usage;
  } catch { run.specialistAnswer = null; }
  await save(analysisId, run);
  return run;
}

async function runStatTestSpecialist(analysisId, run, { groupColumn, valueColumn }) {
  const full = await fullResult(analysisId, run.id);
  if (!full) throw Object.assign(Error('셀 결과를 다시 계산하지 못했습니다.'), { user: true });
  if (full.truncated) throw Object.assign(Error(`셀 결과가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘어 일부만으로 계산하게 됩니다. SQL로 먼저 집계하거나 행을 줄여 주세요.`), { user: true });
  const r = runStatTest(full, { groupColumn, valueColumn });
  run.specialistResult = r;
  run.specialistStale = false;
  run.specialist = { name: 'stattest', groupColumn, valueColumn, approvedAt: Date.now() };
  const facts = { 그룹별: r.groups, 주검정: r.test, 순위검정: r.robust, 유의수준: r.alpha, 결론: r.significant ? '유의한 차이' : '유의한 차이 없음', 두검정일치: r.agree };
  try {
    const answer = await ask(run.agent, `통계 검정 전문 에이전트(${r.engine.source})를 사용자가 승인해 이 Mac에서 실행한 실제 결과다:\n` + JSON.stringify(facts) +
      '\n이 숫자만 근거로 한국어 3~4문장으로 설명하라. 그룹 평균 차이와 95% 신뢰구간(있으면), p값과 유의수준 0.05 기준 결론, 효과 크기의 크기감, 순위 검정과 결론이 같은지 말하라. 유의하다는 것이 인과를 뜻하지 않는다는 점과 표본 단위(행이 무엇인지)를 확인하라는 점을 덧붙여라.',
      { ...(run.model ? { model: run.model } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat', ...(run.session ? { session: run.session } : {}) });
    run.specialistAnswer = splitSuggestions(answer.text).answer;
    run.session = answer.session;
    if (answer.usage) run.context = answer.usage;
  } catch { run.specialistAnswer = null; }
  await save(analysisId, run);
  return run;
}

async function runContributionSpecialist(analysisId, run, table, { timeColumn, groupColumn, valueColumn, weeks }) {
  if (![timeColumn, groupColumn, valueColumn].every(c => table.columns.includes(c)))
    throw Object.assign(Error('날짜 열·구분 열·값 열을 원본에서 찾을 수 없습니다.'), { user: true });
  const q = name => '"' + String(name).replaceAll('"', '""') + '"';
  // Summed per day and group by the engine (typed values), so large sources stay small here.
  let input;
  try { input = await selectAll(table, `SELECT CAST(CAST(${q(timeColumn)} AS DATE) AS VARCHAR) AS ${q(timeColumn)}, CAST(${q(groupColumn)} AS VARCHAR) AS ${q(groupColumn)}, CAST(SUM(${q(valueColumn)}) AS DOUBLE) AS ${q(valueColumn)} FROM data WHERE ${q(timeColumn)} IS NOT NULL GROUP BY 1, 2`); }
  catch { throw Object.assign(Error('날짜 열은 날짜로, 값 열은 숫자로 읽을 수 있어야 합니다. 다른 열을 골라 주세요.'), { user: true }); }
  const r = runContribution(input, { timeColumn, groupColumn, valueColumn, weeks });
  run.specialistResult = r;
  run.specialist = { name: 'contribution', timeColumn, groupColumn, valueColumn, weeks: r.weeks, approvedAt: Date.now() };
  const facts = { 직전기간: r.earlier, 최근기간: r.later, 전체변화: r.totalDelta, 전체변화퍼센트: r.totalChangePct, 구분열: groupColumn, 값열: valueColumn,
    구분값별: r.items.map(i => ({ 이름: i.name, 직전: i.before, 최근: i.after, 변화: i.delta, 변화퍼센트: i.changePct, 전체변화에서의비중퍼센트: i.sharePct })) };
  try {
    const answer = await ask(run.agent, `기여도 분해 전문 에이전트(${r.engine.source})를 사용자가 승인해 이 Mac에서 실행한 실제 결과다:\n` + JSON.stringify(facts) +
      '\n이 숫자만 근거로 한국어 3~4문장으로 설명하라. 전체가 얼마에서 얼마로 변했는지, 그 변화를 가장 크게 만든 구분값 2~3개(변화량과 전체 변화에서의 비중), 반대 방향으로 움직여 일부를 상쇄한 구분값이 있으면 그것을 말하라. 비중이 100%를 넘거나 음수일 수 있다는 점은 상쇄 때문이라고 짧게 풀어 써라. 이것은 “어디서 변했는지”이지 “왜 변했는지(원인)”가 아니라는 점을 덧붙여라.',
      { ...(run.model ? { model: run.model } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat', ...(run.session ? { session: run.session } : {}) });
    run.specialistAnswer = splitSuggestions(answer.text).answer;
    run.session = answer.session;
    if (answer.usage) run.context = answer.usage;
  } catch { run.specialistAnswer = null; }
  await save(analysisId, run);
  return run;
}

async function runAnomalySpecialist(analysisId, run, input, { timeColumn, valueColumn }) {
  const r = runAnomaly(input, { timeColumn, valueColumn });
  run.specialistResult = r;
  run.specialist = { name: 'anomaly', timeColumn, valueColumn, approvedAt: Date.now() };
  const unit = r.grain === 'day' ? '일' : '주';
  const facts = { 단위: unit, 구간수: r.total, 기준: `이웃 ±${r.window}${unit} 중앙값 대비 로버스트 z > ${r.threshold}`,
    이상치: r.anomalies.slice(0, 30), 이상치수: r.anomalies.length };
  try {
    const answer = await ask(run.agent, `이상치 전문 에이전트(${r.engine.source})를 사용자가 승인해 이 Mac에서 실행한 실제 결과다:\n` + JSON.stringify(facts) +
      '\n이 숫자만 근거로 한국어 3~4문장으로 설명하라. 언제 얼마나 높/낮았는지(기대값 대비 %), 몰려 있는지 흩어져 있는지, 원인은 데이터로 확인해야 한다는 점(행사·집계 오류·결측 등 가능성)을 말하라. 이상치가 없으면 없다고 말하라.',
      { ...(run.model ? { model: run.model } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat', ...(run.session ? { session: run.session } : {}) });
    run.specialistAnswer = splitSuggestions(answer.text).answer;
    run.session = answer.session;
    if (answer.usage) run.context = answer.usage;
  } catch { run.specialistAnswer = null; }
  await save(analysisId, run);
  return run;
}

// ── Agent edits an existing cell: the result is a pending proposal the user
// applies or discards; applied versions are kept so the change can be undone.
const VERSION_KEYS = ['title', 'steps', 'chart', 'note', 'outputs', 'result', 'answer', 'answerStale', 'answerRows', 'context', 'wikiUsed', 'suggestions', 'cellRefs'];
const snapshot = run => Object.fromEntries(VERSION_KEYS.map(k => [k, run[k] ?? null]));

// The agent explains one cell: what each step of its code does and how to read the result.
// Nothing about the cell changes except the stored explanation.
export async function explainCell(analysisId, runId, { model, effort } = {}) {
  const run = await readRun(analysisId, runId);
  if (!run || run.kind === 'note' || !run.steps?.length) throw Object.assign(Error('설명할 코드가 있는 셀이 아닙니다.'), { user: true });
  const agent = AGENTS.has(run.agent) ? run.agent : 'claude';
  const failed = run.outputs?.find(o => !o.ok);
  const prompt = [
    '[MadBI 셀 설명 요청] 아래 분석 셀의 코드를 처음 보는 사람에게 한국어로 설명하라. 코드를 고치거나 새 코드를 제안하지 않는다.',
    '실행 환경: SQL은 DuckDB, 원본 표 이름은 data, 앞 셀 결과는 cell_01…, 파라미터는 {{이름}}. Python은 pandas, 입력은 df, 결과는 result.',
    `셀 제목: ${run.title}`, ...(run.question ? [`원래 질문: ${run.question}`] : []),
    ...run.steps.map((s, i) => `${i + 1}단계 (${s.language === 'sql' ? 'SQL' : 'Python'}):\n${s.code}`),
    failed ? `실행 결과: ${failed.index + 1}단계에서 실패 — ${failed.error}` : run.result ? 'MadBI가 실행한 실제 결과(앞부분):\n' + preview(run.result) : '실행 결과: 없음',
    '형식: ① 한 문장 요약 ② 단계별로 무엇을 하는지(절·함수 단위로, 왜 필요한지) ③ 결과 표를 읽는 법 ④ 주의할 점(빈 값, 중복, 나눗셈, 필터 등 이 코드에서 실제로 해당하는 것만).',
    '규칙: 결과에 없는 숫자를 만들지 않는다. 확인할 수 없는 것은 확인할 수 없다고 쓴다. 300~600자 정도로 쓴다.',
  ].join('\n');
  const reply = await ask(agent, prompt, { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' });
  const text = String(reply.text ?? '').trim();
  if (!text) throw Object.assign(Error('에이전트가 설명을 보내지 않았습니다.'), { user: true });
  // Re-read: the cell may have been edited while the agent was writing.
  const now = await readRun(analysisId, runId);
  if (!now) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  now.explanation = { text: text.slice(0, 8000), at: Date.now(), agent, code: codeKey(run.steps) };
  await save(analysisId, now);
  return now;
}

export async function removeExplanation(analysisId, runId) {
  const run = await readRun(analysisId, runId);
  if (!run) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  delete run.explanation;
  await save(analysisId, run);
  return run;
}

export async function proposeRevision(analysisId, runId, { instruction, model, effort, share }, emit) {
  const run = await readRun(analysisId, runId);
  const table = await cellTable(analysisId);
  if (!run || !table) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 2000)
    throw Object.assign(Error('수정할 내용을 적어 주세요.'), { user: true });
  const description = limitShare(await describeTable(table), share);
  const wiki = share?.wiki === false ? noWiki : await contextFor(run.question + ' ' + instruction, { columns: table.columns }).catch(() => noWiki);
  const options = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: run.agent === 'antigravity' ? 'plan' : 'chat',
    ...(run.session ? { session: run.session } : {}) };
  emit?.({ type: 'status', text: '에이전트가 셀을 고치는 중…' });
  const prompt = !run.session ? planPrompt(`아래 분석 셀을 이 지시대로 고쳐라: ${instruction.trim()}\n현재 셀: ${JSON.stringify({ title: run.title, steps: run.steps, chart: run.chart, note: run.note })}`,
      description, null, wiki.text, await readParams(analysisId), cellTables(await listRuns(analysisId), runId), []) : [
    '[MadBI 셀 수정 요청] 아래 분석 셀을 사용자의 지시대로 고쳐라. 실행 환경과 규칙은 앞과 같다.',
    `표 data: ${description.rowCount}행. 열: ${description.columns.map(c => `${c.name} (${c.type})`).join(', ')}`,
    ...(wiki.text ? ['MadBI 위키(정의를 따른다):', wiki.text] : []),
    `원래 질문: ${run.question}`,
    `현재 셀: ${JSON.stringify({ title: run.title, steps: run.steps, chart: run.chart, note: run.note })}`,
    `수정 지시: ${instruction.trim()}`,
    CHART_GUIDE,
    '고친 셀 전체를 같은 JSON 형식 하나로 ```json 블록에 보내라: {"title","steps","chart","specialist":null,"note"}',
  ].join('\n');
  let reply = await ask(run.agent, prompt, options);
  let plan; try { plan = validPlan(extractJson(reply.text), table.columns); } catch { plan = null; }
  if (!plan) throw Object.assign(Error('에이전트 응답에서 고친 코드를 찾지 못했습니다.'), { user: true });
  emit?.({ type: 'status', text: '고친 코드를 실행하는 중…' });
  // The agent wrote cell_NN by today's positions, so the new code's refs are positional.
  const runsNow = await listRuns(analysisId), positional = { ...run, cellRefs: undefined };
  const paramsNow = await readParams(analysisId), extrasNow = (await loadExtras(analysisId)).map(e => ({ alias: e.alias, table: e.table }));
  const context = p => ({ params: paramsNow, cells: cellsFor(runsNow, refsFor(runsNow, positional, p.steps)), extras: extrasNow });
  let executed = await runSteps(table, plan.steps, context(plan));
  const failed = executed.outputs.find(o => !o.ok);
  if (failed) {
    reply = await ask(run.agent, `${failed.index + 1}단계 실행 오류: ${failed.error}\n고친 전체 JSON을 다시 보내라.`, { ...options, session: reply.session });
    let fixed; try { fixed = validPlan(extractJson(reply.text), table.columns); } catch { fixed = null; }
    if (fixed) { plan = fixed; executed = await runSteps(table, plan.steps, context(plan)); }
  }
  let answer = null, usage = reply.usage, session = reply.session;
  if (executed.final) {
    emit?.({ type: 'status', text: '바뀐 결과를 해석하는 중…' });
    try {
      const a = await ask(run.agent, '고친 코드를 실행한 실제 결과다:\n' + preview(executed.final) +
        `\n이 결과만 근거로 사용자의 요청("${run.question}" / 수정: "${instruction.trim()}")에 한국어 3~5문장으로 답하라. 코드 블록 없이.`, { ...options, session });
      answer = a.text.trim(); session = a.session; usage = a.usage ?? usage;
    } catch {}
  }
  run.pending = { instruction: instruction.trim(), createdAt: Date.now(), session, title: plan.title, steps: plan.steps, chart: chartForResult(plan.chart,executed.final),
    cellRefs: refsFor(runsNow, positional, plan.steps), usesParams: usesParams(plan.steps), usesCells: usesCells(plan.steps),
    note: plan.note, outputs: executed.outputs.map(({ rows, ...rest }) => rest), result: executed.final, answer, answerRows: answer ? rowsKey(executed.final) : null, context: usage ?? run.context,
    wikiUsed: wiki.used };
  await save(analysisId, run);
  return run;
}

export async function resolveRevision(analysisId, runId, action) {
  const run = await readRun(analysisId, runId);
  if (!run) throw Object.assign(Error('분석 셀을 찾을 수 없습니다.'), { user: true });
  if (action === 'apply' && run.pending && (!run.pending.result || run.pending.outputs?.some(o => !o.ok)))
    throw Object.assign(Error('실행되지 않은 제안은 적용할 수 없습니다. 취소한 뒤 다시 요청해 주세요.'), { user: true });
  if (action === 'apply' && run.pending) {
    run.history = [...(run.history ?? []), { ...snapshot(run), replacedAt: Date.now() }].slice(-10);
    const { instruction, createdAt, session, ...next } = run.pending;
    Object.assign(run, next, { session: session ?? run.session, revisedAt: Date.now(), lastInstruction: instruction, answerStale: false, editedAt: null,
      ...(['stattest', 'correlation'].includes(run.specialistResult?.kind) ? { specialistStale: true } : {}) });
    delete run.pending;
  } else if (action === 'discard') {
    delete run.pending;
  } else if (action === 'undo' && run.history?.length) {
    const previous = run.history.pop();
    const { replacedAt, ...state } = previous;
    // History saved before fingerprints existed has no answerRows: don't keep the newer one.
    Object.assign(run, state, { answerRows: state.answerRows ?? null, undoneAt: Date.now() });
  } else throw Object.assign(Error('적용할 변경이 없습니다.'), { user: true });
  // The code may have started or stopped using parameters or earlier cells.
  if (run.steps?.length) Object.assign(run, { usesParams: usesParams(run.steps), usesCells: usesCells(run.steps) });
  await save(analysisId, run);
  return run;
}

export async function saveDashboard(analysisId, ids) {
  if (!uuid.test(analysisId) || !Array.isArray(ids) || ids.length > 500 || !ids.every(id => uuid.test(id))) return false;
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'dashboard.json'), JSON.stringify(ids), { mode: 0o600 });
  return true;
}

// ── Source filter (dashboard filter) ──────────────────────────────────────
// Conditions on source columns that every cell of the analysis is computed under.
export async function readFilters(analysisId) {
  if (!uuid.test(analysisId)) return [];
  try { return JSON.parse(await readFile(path.join(runsDir(analysisId), 'filters.json'), 'utf8')); } catch { return []; }
}
export async function saveFilters(analysisId, list) {
  const table = await loadTable(analysisId);
  if (!table || !Array.isArray(list) || list.length > 8) return null;
  const clean = [];
  for (const f of list) {
    if (!f || !table.columns.includes(f.column) || clean.some(c => c.column === f.column) || !Array.isArray(f.values) || !f.values.length || f.values.length > 100 ||
        f.values.some(v => !(v === null || (typeof v === 'string' && v.length <= 200))) || new Set(f.values).size !== f.values.length) return null;
    clean.push({ column: f.column, values: [...f.values] });
  }
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'filters.json'), JSON.stringify(clean), { mode: 0o600 });
  return clean;
}
// The source as cells see it: with the saved filters attached (a filter on a column the source no longer has is dropped).
async function cellTable(analysisId) {
  const table = await loadTable(analysisId);
  if (!table) return table;
  const filters = (await readFilters(analysisId)).filter(f => table.columns.includes(f.column));
  return filters.length ? { ...table, filters } : table;
}

// ── Analysis parameters and cross-cell references ─────────────────────────
const PARAM_TYPES = new Set(['number', 'text', 'date']);
export async function readParams(analysisId) {
  if (!uuid.test(analysisId)) return [];
  try { return JSON.parse(await readFile(path.join(runsDir(analysisId), 'params.json'), 'utf8')); } catch { return []; }
}
// Optional input widget of a parameter: a list of choices or a numeric slider.
// undefined = no control, null = malformed.
function paramControl(p) {
  const c = p.control;
  if (c == null) return undefined;
  if (c.kind === 'select') {
    if (!Array.isArray(c.options) || c.options.length < 2 || c.options.length > 60 || new Set(c.options).size !== c.options.length ||
        c.options.some(o => typeof o !== 'string' || !o || o.length > 100) || !c.options.includes(p.value) ||
        (p.type === 'number' && c.options.some(o => !Number.isFinite(Number(o)))) || p.type === 'date') return null;
    return { kind: 'select', options: c.options };
  }
  if (c.kind === 'slider') {
    const value = Number(p.value);
    if (p.type !== 'number' || ![c.min, c.max, c.step].every(Number.isFinite) || c.min >= c.max || c.step <= 0 ||
        p.value.trim() === '' || !Number.isFinite(value) || value < c.min || value > c.max) return null;
    return { kind: 'slider', min: c.min, max: c.max, step: c.step };
  }
  return null;
}
export async function saveParams(analysisId, list) {
  if (!uuid.test(analysisId) || !Array.isArray(list) || list.length > 30) return null;
  const clean = [];
  for (const p of list) {
    if (!p || !PARAM_NAME.test(p.name) || !PARAM_TYPES.has(p.type) || typeof p.value !== 'string' || p.value.length > 200 ||
        clean.some(c => c.name === p.name)) return null;
    const control = paramControl(p);
    if (control === null) return null;
    clean.push({ name: p.name, type: p.type, value: p.value, ...(typeof p.label === 'string' ? { label: p.label.slice(0, 60) } : {}),
      ...(control ? { control } : {}) });
  }
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'params.json'), JSON.stringify(clean), { mode: 0o600 });
  return clean;
}
// cell_01 … in the current order; a cell sees only the cells before it.
export function cellTables(runs, beforeId) {
  const out = {};
  for (const [i, run] of runs.entries()) {
    if (run.id === beforeId) break;
    // Steps ride along so a cut result can be recomputed in full when used.
    if (run.result) out['cell_' + String(i + 1).padStart(2, '0')] = run.result.truncated && run.steps?.length ? { ...run.result, steps: run.steps } : run.result;
  }
  return out;
}
// cell_NN names are positions, which shift when cells are deleted or moved.
// When a cell runs, the cell each name meant is recorded by id (cellRefs) and
// later runs, recomputes and exports follow those ids.
const CELL_NAME = /\bcell_(\d{2})\b/g;
const cellNames = steps => [...new Set((steps ?? []).flatMap(s => [...String(s.code ?? '').matchAll(CELL_NAME)].map(m => 'cell_' + m[1])))];
export function refsFor(runs, run, steps) {
  const at = run ? runs.findIndex(r => r.id === run.id) : -1;
  const before = at >= 0 ? runs.slice(0, at) : runs;
  const refs = {};
  for (const name of cellNames(steps)) {
    const id = run?.cellRefs?.[name] ?? before[Number(name.slice(5)) - 1]?.id;
    if (id) refs[name] = id;
  }
  return refs;
}
export function cellsFor(runs, refs, depth = 0) {
  const out = {};
  for (const [name, id] of Object.entries(refs ?? {})) {
    const target = runs.find(r => r.id === id);
    if (!target?.result) continue;
    out[name] = target.result.truncated && target.steps?.length && depth < 8
      ? { ...target.result, steps: target.steps, cells: cellsFor(runs, refsFor(runs, target, target.steps), depth + 1) } : target.result;
  }
  return out;
}

const usesParams = steps => (steps ?? []).some(s => /\{\{\s*[A-Za-z_]/.test(s.code) || /\bparams\b/.test(s.code));
const usesCells = steps => (steps ?? []).some(s => /\bcell_\d{2}\b/.test(s.code) || /\bcells\b/.test(s.code));

// Hash the saved configuration, excluding timestamps, previous results and
// answers. Object-property order and parameter-definition order are immaterial;
// notebook and step order, chart series order and frozen bindings are not.
function canonicalSetting(value) {
  if (Array.isArray(value)) return value.map(canonicalSetting);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalSetting(value[key])]));
  return value;
}

export async function snapshotRoundCells(parentId) {
  if (!uuid.test(parentId)) throw Error('이전 회차의 분석 ID를 확인해 주세요.');
  if ((await storedList(parentId, 'tables.json', [], true)).length)
    throw Object.assign(Error('갱신 불가: 추가 표를 쓰는 보고서'), { user: true });
  const {runs, dashboard} = await readNotebook(parentId, true);
  const params = await storedList(parentId, 'params.json', [], true);
  const cells = runs.map(run => {
    if (run.kind === 'note') return {id: run.id, kind: 'note', title: run.title, text: run.text};
    const {id, agent, model, manual, title, question, note, steps, chart, tableView} = run;
    // tableView (table tools) is added only when set, so cells without one keep their earlier settings digest.
    return {id, agent, model, manual, title, question, note, steps, chart, ...(tableView ? {tableView} : {}), cellRefs: refsFor(runs, run, steps)};
  });
  // IDs change in each copy. A binding to the same notebook position denotes
  // the same configuration across generations, even after user reordering.
  const positions = new Map(cells.map((cell, i) => [cell.id, i + 1]));
  const normalized = cells.map(({id, cellRefs, ...fields}) => ({...fields, cellRefs: Object.fromEntries(
    Object.entries(cellRefs ?? {}).map(([alias, target]) => [alias, positions.get(target) ?? null]))}));
  const sortedParams = [...params].sort((a, b) => a.name.localeCompare(b.name));
  const settings = {cells:normalized, params:sortedParams,
    dashboard:dashboard?.filter(id => positions.has(id)).map(id => positions.get(id)) ?? null};
  // Earlier releases only hashed calculations. This digest can identify old
  // candidates, but cannot confirm that their copied notes and selections match.
  const legacy = {cells:normalized.map(({steps, chart, cellRefs}) => ({steps,chart,cellRefs})), params:sortedParams};
  const hash = value => sha256(JSON.stringify(canonicalSetting(value)));
  return {parentId, cells, params, dashboard, settingsHash:hash(settings), legacySettingsHash:hash(legacy)};
}

export async function cloneRoundCells(analysisId, {parentId, cells, params, dashboard}) {
  if (!uuid.test(analysisId) || !uuid.test(parentId) || analysisId === parentId)
    throw Error('새 회차와 이전 회차의 분석 ID를 확인해 주세요.');
  const table = await loadTable(analysisId);
  if (!table) throw Error('새 회차의 원본 표를 찾을 수 없습니다.');
  const ids = new Map(cells.map(cell => [cell.id, randomUUID()]));
  const order = cells.map(cell => ids.get(cell.id));
  const createdAt = Date.now();
  for (const cell of cells) {
    // roundSource: the previous round's cell this one repeats (the dashboard compares their numbers).
    const run = {...cell, id: ids.get(cell.id), analysisId, createdAt, roundCopy: true, roundSource: cell.id};
    if (cell.kind !== 'note') {
      const refs = {};
      for (const [alias, target] of Object.entries(cell.cellRefs)) {
        // A deleted target remains missing. Leaving its alias unbound would let
        // refsFor attach it to an unrelated cell now occupying that position.
        if (!ids.has(target)) ids.set(target, randomUUID());
        refs[alias] = ids.get(target);
      }
      Object.assign(run, {cellRefs: refs, rows: table.rowCount ?? table.rows.length, sourceId: table.sourceId,
        usesParams: usesParams(cell.steps), usesCells: usesCells(cell.steps), freshSession: true});
    }
    await save(analysisId, run);
  }
  const dir = runsDir(analysisId);
  await mkdir(dir, {recursive: true});
  await writeFile(path.join(dir, 'order.json'), JSON.stringify(order), {mode: 0o600});
  if (!await saveParams(analysisId, params)) throw Error('이전 회차의 파라미터 형식을 확인해 주세요.');
  // Filters carry over; one on a column the new file lacks is dropped rather than failing the round.
  await saveFilters(analysisId, (await readFilters(parentId)).filter(f => table.columns.includes(f.column)));
  if (dashboard) {
    const visible = new Set(cells.map(cell => cell.id));
    const selection = dashboard.filter(id => visible.has(id)).map(id => ids.get(id));
    await writeFile(path.join(dir, 'dashboard.json'), JSON.stringify(selection), {mode: 0o600});
  }
  return recomputeAll(analysisId, {newRound: true});
}

// A frozen dependency can appear below its consumer after a user moves a cell.
// Fresh rounds start without cached results, so compute inputs first while
// keeping the user's display order (and original cell_NN aliases) intact.
function dependencyOrder(runs) {
  const byId = new Map(runs.map(run => [run.id, run]));
  const seen = new Set(), ordered = [];
  function visit(run) {
    if (seen.has(run.id)) return;
    seen.add(run.id);
    for (const id of Object.values(run.cellRefs ?? {})) {
      const target = byId.get(id);
      if (target) visit(target);
    }
    ordered.push(run);
  }
  for (const run of runs) visit(run);
  return ordered;
}

// Re-run every cell with the current parameters (no agent calls).
export async function recomputeAll(analysisId, {newRound = false} = {}) {
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const params = newRound ? await storedList(analysisId, 'params.json', [], true) : await readParams(analysisId);
  const {runs} = await readNotebook(analysisId, newRound);
  const extras = (await loadExtras(analysisId)).map(e => ({ alias: e.alias, table: e.table }));
  const summary = [];
  const orderedByRef = newRound || runs.some(run => run.roundCopy);
  const available = orderedByRef ? [] : runs;
  for (const run of orderedByRef ? dependencyOrder(runs) : runs) {
    if (!run.steps?.length) continue;
    const before = JSON.stringify(run.result?.rows ?? null);
    const executed = await runSteps(table, run.steps, { params, cells: cellsFor(available, refsFor(runs, run, run.steps)), extras, failOnSystemError: newRound });
    run.outputs = executed.outputs.map(({ rows, ...rest }) => rest);
    run.result = executed.final;
    const changed = before !== JSON.stringify(run.result?.rows ?? null);
    // The agent's interpretation describes the result before this recompute (e.g. another threshold).
    if (run.answer && run.answerRows && run.answerStale !== 'edit') run.answerStale = rowsKey(run.result) === run.answerRows ? false : 'recompute';
    else if (changed && run.answer) run.answerStale = run.answerStale || 'recompute';
    // A statistical test was computed from this cell's result, so it is now out of date.
    if (changed && ['stattest', 'correlation'].includes(run.specialistResult?.kind)) run.specialistStale = true;
    run.recomputedAt = Date.now();
    await save(analysisId, run);
    if (orderedByRef) available.push(run);
    summary.push({ id: run.id, ok: executed.outputs.every(o => o.ok), changed });
  }
  return { runs: newRound ? runs : await listRuns(analysisId), summary };
}

// Memo cells: the user's own Markdown notes between analysis cells.
// ── Report: the selected agent writes a narrative over the whole notebook,
// using only what the cells actually computed. Fresh session (no carry-over).
function specialistFacts(run) {
  const r = run.specialistResult;
  if (!r) return null;
  if (r.kind === 'custom') return { 종류: `전문 에이전트 ${r.name}`, 입력: r.inputs, 숫자: r.stats, 검증: r.validation, 가정: r.assumptions };
  if (['regression','changepoint'].includes(r.kind)) { const {points,...facts} = r; return facts; }
  if (r.kind === 'anomaly') return { 종류: '이상치 탐지', 단위: r.grain, 구간: r.total, 이상치: r.anomalies.slice(0, 10) };
  if (r.kind === 'stattest') return { 종류: '통계 검정', 검정: r.test, 순위검정: r.robust, 그룹: r.groups, 유의: r.significant };
  if (r.kind === 'correlation') return { 종류: '상관 분석', 강한순: r.strongest.slice(0, 5) };
  if (r.kind === 'contribution') return { 종류: '기여도 분해', 직전기간: r.earlier, 최근기간: r.later, 전체변화: r.totalDelta, 전체변화퍼센트: r.totalChangePct, 구분값별변화: r.items.slice(0, 8).map(i => ({ 이름: i.name, 변화: i.delta, 비중퍼센트: i.sharePct })) };
  if (r.backtest) return { 종류: 'Timestral 백테스트', 평균오차퍼센트: r.backtest.mape, 기준_평균오차퍼센트: r.backtest.naiveMape, 구간적중: `${r.backtest.coverage}/${r.backtest.total}` };
  if (r.forecast) return { 종류: 'Timestral 예측', 예측: r.forecast };
  return null;
}
// What each cell asked and found, compact enough to hand to an agent.
function notebookFacts(runs, { rows = 12, answer = 2000 } = {}) {
  return runs.map((run, i) => run.kind === 'note' ? { 번호: i + 1, 메모: String(run.text ?? '').slice(0, 1500) } : {
    번호: i + 1, 제목: run.title, 질문: run.question, 해석: run.answer ? run.answer.slice(0, answer) : null,
    ...(run.answer && run.answerStale ? { 해석주의: '이 해석은 코드 수정·파라미터 변경 전 결과 기준이라 지금 결과와 다를 수 있음 — 수치·행 수는 결과를 따를 것' } : {}),
    결과: run.result ? { 열: run.result.columns, 전체행수: run.result.total ?? run.result.rows.length,
      앞행: run.result.rows.slice(0, rows), ...(run.result.rows.length > rows ? { 뒷행: run.result.rows.slice(-3) } : {}) } : null,
    전문에이전트: specialistFacts(run), 전문에이전트해석: run.specialistAnswer ? run.specialistAnswer.slice(0, answer) : null, 메모: run.note || null,
    // A cell whose last run failed is listed as failed rather than left out.
    ...(run.steps?.length && !run.result ? { 실패: String(run.outputs?.find(o => !o.ok)?.error ?? '결과 없음').slice(0, 200) } : {}) })
    .filter(c => c.메모 || c.결과 || c.전문에이전트 || c.실패);
}
// Current parameter values, so a report or chat reads results against today's threshold.
const paramLine = params => params?.length ? '현재 파라미터: ' + params.map(p => `${p.name}=${p.value}${p.label ? `(${p.label})` : ''}`).join(', ') : '';
export async function notebookSummary(analysisId) {
  if (!uuid.test(analysisId)) return null;
  const cells = notebookFacts(await listRuns(analysisId), { rows: 5, answer: 400 });
  const params = paramLine(await readParams(analysisId));
  return { count: cells.length, text: [...(params ? [params] : []), ...cells.map(c => JSON.stringify(c))].join('\n') };
}
export async function readReport(analysisId) {
  if (!uuid.test(analysisId)) return null;
  try { return JSON.parse(await readFile(path.join(runsDir(analysisId), 'report.json'), 'utf8')); } catch { return null; }
}

// Keep the plotted columns from the exact cell results used to write the report.
// Editing or removing a notebook cell later must not change a saved report's figures.
function reportFigures(cells, runs) {
  const figures = [];
  for (const cell of cells) {
    const {chart, result, title} = runs[cell.번호 - 1];
    if (!chart || chart.type === 'none' || !result?.rows?.length) continue;
    const fields = new Set([chart.x, chart.series, ...(chart.y ?? []), ...(chart.y2 ?? []),
      ...(chart.refLines ?? []).map(line=>line.column)]);
    const indices = result.columns.map((column,i)=>fields.has(column) ? i : -1).filter(i=>i >= 0);
    if (!indices.length) continue;
    figures.push({cell:cell.번호, title, chart, result:{
      columns:indices.map(i=>result.columns[i]), rows:result.rows.map(row=>indices.map(i=>row[i])),
      ...(result.types ? {types:indices.map(i=>result.types[i])} : {}),
      truncated:Boolean(result.truncated), total:result.total
    }});
  }
  return figures;
}

export async function writeReport(analysisId, { agent, model, effort }) {
  if (!uuid.test(analysisId) || !AGENTS.has(agent)) throw Object.assign(Error('에이전트를 확인해 주세요.'), { user: true });
  const table = await loadTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const runs = await listRuns(analysisId);
  const {evidenceFor} = await import('./wiki-evidence.server.mjs');
  const {dataKey} = await evidenceFor(`madbi:analysis/${analysisId}#report`,{table,runs});
  // Keep the prompt within what the agent bridge accepts: fewer rows/shorter text, then only the latest cells.
  let cells = notebookFacts(runs);
  if (JSON.stringify(cells).length > 120_000) cells = notebookFacts(runs, { rows: 5, answer: 600 });
  while (cells.length > 1 && JSON.stringify(cells).length > 120_000) cells = cells.slice(1);
  if (!cells.length) throw Object.assign(Error('보고서로 정리할 분석 셀이 아직 없습니다.'), { user: true });
  const prompt = [
    '[MadBI 분석 보고서] 아래는 사용자가 MadBI에서 실행한 분석 노트북의 실제 결과다. 이것만 근거로 한국어 보고서를 Markdown으로 써라.',
    `원본: ${table.name} (${table.rowCount ?? table.rows.length}행, 열: ${table.columns.join(', ')})`,
    ...[paramLine(await readParams(analysisId))].filter(Boolean),
    '형식: # 제목 / ## 요약(3줄 이내) / ## 주요 발견(항목마다 근거 숫자와 셀 번호 표기, 예: "(셀 02)") / ## 한계와 주의 / ## 다음 단계(2~3개).',
    '규칙: 아래에 없는 숫자·사실은 쓰지 않는다. 예측·검정·이상치는 전문 에이전트 결과 숫자를 그대로 쓴다. 인과를 단정하지 않는다. ‘실패’가 있는 셀은 결과로 쓰지 말고 ‘한계와 주의’에 한 줄로 적는다. ‘해석주의’가 있는 해석보다 결과 숫자를 따른다. 코드 블록 없이. 1,500자 안팎.',
    JSON.stringify(cells),
  ].join('\n');
  const reply = await ask(agent, prompt, { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' });
  const report = { dataKey, text: splitSuggestions(reply.text).answer, agent, model: model ?? null, createdAt: Date.now(),
    cells: cells.length, figures: reportFigures(cells, runs), context: reply.usage ?? null };
  await mkdir(runsDir(analysisId), { recursive: true });
  await writeFile(path.join(runsDir(analysisId), 'report.json'), JSON.stringify(report), { mode: 0o600 });
  return report;
}

// ── Review: another agent checks the saved report against the same cell results.
// It does not rewrite the report; it lists sentences whose numbers or claims the cells
// do not support. Stored with the report it reviewed (reviews of an older report are dropped).
const REVIEW_KINDS = new Set(['number', 'unsupported', 'causal', 'missing', 'other']);
export async function reviewReport(analysisId, { agent, model, effort }) {
  if (!uuid.test(analysisId) || !AGENTS.has(agent)) throw Object.assign(Error('검토할 에이전트를 확인해 주세요.'), { user: true });
  const report = await readReport(analysisId);
  if (!report?.text) throw Object.assign(Error('검토할 보고서가 없습니다. 먼저 보고서를 써 주세요.'), { user: true });
  const runs = await listRuns(analysisId);
  let cells = notebookFacts(runs);
  if (JSON.stringify(cells).length > 120_000) cells = notebookFacts(runs, { rows: 5, answer: 600 });
  while (cells.length > 1 && JSON.stringify(cells).length > 120_000) cells = cells.slice(1);
  const prompt = [
    '[MadBI 보고서 검토] 너는 검토자다. 아래 보고서를 노트북의 실제 셀 결과와 한 문장씩 대조하라. 보고서를 고쳐 쓰지 말고 문제만 찾는다.',
    '찾을 것: number(셀 결과와 다른 숫자, 잘못된 계산·비율·증감), unsupported(셀에 근거가 없는 주장), causal(결과만으로 원인을 단정), missing(셀에 있는 중요한 결과·한계를 빠뜨림), other.',
    '각 문제는 보고서의 해당 문장을 그대로 인용하고, 근거 셀 번호와 셀의 실제 값을 적는다. 문제가 없으면 빈 목록을 보낸다. 확실하지 않은 것은 넣지 않는다.',
    '응답은 ```json 블록 하나: {"verdict":"한 줄 총평","issues":[{"kind":"number|unsupported|causal|missing|other","quote":"보고서 문장","cell":2,"evidence":"셀의 실제 값","fix":"고칠 방향 한 줄"}]}',
    '[보고서]', report.text, '[셀 결과]', JSON.stringify(cells),
  ].join('\n');
  const reply = await ask(agent, prompt, { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' });
  let parsed; try { parsed = extractJson(reply.text); } catch { parsed = null; }
  if (!parsed || !Array.isArray(parsed.issues)) throw Object.assign(Error('검토 응답을 읽지 못했습니다. 다시 시도해 주세요.'), { user: true });
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const issues = parsed.issues.slice(0, 30).map(i => ({ kind: REVIEW_KINDS.has(i?.kind) ? i.kind : 'other', quote: str(i?.quote, 400), cell: Number.isSafeInteger(i?.cell) ? i.cell : null,
    evidence: str(i?.evidence, 400), fix: str(i?.fix, 300), found: Boolean(i?.quote && report.text.includes(String(i.quote).trim())) })).filter(i => i.quote || i.evidence);
  const review = { agent, model: model ?? null, at: Date.now(), reportAt: report.createdAt, verdict: str(parsed.verdict, 300), issues };
  report.review = review;
  await writeFile(path.join(runsDir(analysisId), 'report.json'), JSON.stringify(report), { mode: 0o600 });
  return report;
}

// ── Auto explore: the agent proposes a few distinct first questions for a new
// table, and each runs as an ordinary analysis cell (same session after the first).
export async function explore(analysisId, { agent, model, effort, count = 4 }, emit) {
  if (!uuid.test(analysisId) || !AGENTS.has(agent)) throw Object.assign(Error('에이전트를 확인해 주세요.'), { user: true });
  const table = await loadTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const n = Math.min(5, Math.max(2, Number(count) || 4));
  const description = await describeTable(table);
  emit({ type: 'status', text: '에이전트가 탐색할 질문을 고르는 중…' });
  const reply = await ask(agent, [
    '[MadBI 자동 탐색] 처음 보는 표를 분석가로서 훑어보려 한다. 한 셀씩 실행할 자연어 분석 요청을 ' + n + '개 골라라.',
    `표: ${table.name} · ${description.rowCount}행. 열: ${description.columns.map(c => `${c.name} (${c.type}${c.nulls ? `, 빈 값 ${c.nulls}행` : ''}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ')}`,
    `앞 5행: ${JSON.stringify(description.sample.rows.slice(0, 5))}`,
    '서로 다른 관점(전체 규모·추이 / 구성·비중 / 그룹 비교 / 분포·이상치 등)으로 각 요청은 차트가 나오도록 구체적으로(40자 이내, 한국어). 그릴 수 있는 차트는 ' + CHART_TYPES.filter(([type])=>type !== 'none').map(([,label])=>label).join('·') + '이다.',
    CHART_GUIDE,
    '응답은 JSON 문자열 배열 하나만 ```json 블록으로.',
  ].join('\n'), { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' });
  let questions;
  try { questions = extractJson(reply.text); } catch { questions = null; }
  if (!Array.isArray(questions)) throw Object.assign(Error('에이전트가 탐색 질문을 주지 않았습니다.'), { user: true });
  questions = questions.map(q => String(q ?? '').trim().slice(0, 200)).filter(Boolean).slice(0, n);
  if (!questions.length) throw Object.assign(Error('에이전트가 탐색 질문을 주지 않았습니다.'), { user: true });
  emit({ type: 'questions', questions });
  const runs = [];
  for (const [i, question] of questions.entries()) {
    const tag = `(${i + 1}/${questions.length}) `;
    try {
      const run = await analyze(analysisId, { question, agent, model, effort, freshSession: i === 0 },
        Object.assign(e => emit(e.type === 'status' ? { ...e, text: tag + e.text } : e), { cancelled: emit.cancelled }));
      runs.push(run);
      emit({ type: 'run', run });
    } catch (error) {
      if (emit.cancelled?.()) throw error;
      emit({ type: 'status', text: tag + '건너뜀: ' + (error.user ? error.message : '실행 실패') });
    }
  }
  return runs;
}

// ── Code the user writes directly (no agent): runs like an agent cell and
// gets a first chart guess; ‘수정 요청’ can hand it to an agent later.
const DATEISH = /^\d{4}-\d{2}(-\d{2})?/;
export function guessChart(result) {
  if (!result?.columns?.length || result.rows.length < 2) return noChart();
  if (result.columns.length === 1) {
    const y = numericChartColumns(result);
    return result.rows.length >= 30 && y.length && result.rows.some(row => Number.isFinite(row[0]))
      ? {type:'histogram', x:'', y} : noChart();
  }
  const num = i => result.rows.every(r => r[i] === null || typeof r[i] === 'number');
  const y = result.columns.slice(1).filter((_, j) => num(j + 1)).slice(0, 3);
  if (!y.length || num(0) && !result.rows.every(r => DATEISH.test(String(r[0])))) return { type: 'none', x: '', y: [] };
  const dated = result.rows.every(r => r[0] === null || DATEISH.test(String(r[0])));
  if (!dated && result.rows.length > 40) return { type: 'none', x: '', y: [] };
  // (x, 구분, 값) long form: one line/bar per value of the text column.
  const text = result.columns.findIndex((_, i) => i > 0 && !num(i));
  const kinds = text > 0 ? new Set(result.rows.map(r => r[text])).size : 0;
  if (text > 0 && kinds > 1 && kinds <= 8 && y.length) return { type: dated ? 'line' : 'bar', x: result.columns[0], y: [y[0]], series: result.columns[text] };
  // Columns on a very different scale from the first go on the right axis (as lines).
  const peak = c => Math.max(...result.rows.map(r => Math.abs(Number(r[result.columns.indexOf(c)]) || 0)));
  const base = peak(y[0]) || 1;
  const far = y.slice(1).filter(c => { const p = peak(c) || 1; return p * 10 < base || p > base * 10; }).slice(0, 2);
  return { type: dated ? 'line' : 'bar', x: result.columns[0], y: y.filter(c => !far.includes(c)), ...(far.length ? { y2: far } : {}) };
}
export async function createManual(analysisId, { language, code, agent }) {
  if (!uuid.test(analysisId) || !['sql', 'python'].includes(language) || typeof code !== 'string' || !code.trim() || code.length > 20000)
    throw Object.assign(Error('코드를 확인해 주세요.'), { user: true });
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const runs = await listRuns(analysisId);
  const steps = [{ language, purpose: '직접 작성', code: code.trim() }];
  const refs = refsFor(runs, null, steps);
  const executed = await runSteps(table, steps, { params: await readParams(analysisId), cells: cellsFor(runs, refs),
    extras: (await loadExtras(analysisId)).map(e => ({ alias: e.alias, table: e.table })) });
  const label = language === 'sql' ? 'SQL' : 'Python';
  const run = { id: randomUUID(), analysisId, createdAt: Date.now(), question: `(직접 작성한 ${label})`, agent: AGENTS.has(agent) ? agent : 'claude',
    model: null, manual: true, sourceId: table.sourceId, rows: table.rowCount ?? table.rows.length, wikiUsed: [], freshSession: true,
    title: `직접 작성한 ${label}`, steps, chart: guessChart(executed.final), specialist: null, note: '',
    usesParams: usesParams(steps), usesCells: usesCells(steps), cellRefs: refs,
    outputs: executed.outputs.map(({ rows, ...rest }) => rest), result: executed.final };
  await save(analysisId, run);
  return run;
}

export async function saveNote(analysisId, { id, text }) {
  if (!uuid.test(analysisId) || typeof text !== 'string' || text.length > 50_000 || (id != null && !uuid.test(id))) return null;
  const existing = id ? await readRun(analysisId, id) : null;
  if (id && existing?.kind !== 'note') return null;
  const run = existing ?? { id: randomUUID(), analysisId, kind: 'note', createdAt: Date.now() };
  Object.assign(run, { text, title: text.split('\n').find(l => l.trim())?.replace(/^#+\s*/, '').slice(0, 60) || '메모', updatedAt: Date.now() });
  await save(analysisId, run);
  return run;
}

// ── Extra tables: other analyses' CSVs attached by alias (t_<name>) ──────────
function tableLinks(analysisId) {
  try {
    const list = JSON.parse(readFileSync(path.join(runsDir(analysisId), 'tables.json'), 'utf8'));
    if (!Array.isArray(list)) throw Error('추가 표 목록을 읽지 못했습니다.');
    return list;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function writeTableLinks(analysisId, list) {
  const dir = runsDir(analysisId), file = path.join(dir, 'tables.json');
  mkdirSync(dir, {recursive:true});
  writeFileSync(file + '.tmp', JSON.stringify(list), {mode:0o600});
  renameSync(file + '.tmp', file);
  return list;
}
export async function readTables(analysisId) {
  return uuid.test(analysisId) ? tableLinks(analysisId) : [];
}
export async function saveTables(analysisId, list) {
  if (!uuid.test(analysisId) || !Array.isArray(list) || list.length > 8) return null;
  const clean = [];
  for (const t of list) {
    if (!t || !TABLE_ALIAS.test(t.alias) || !uuid.test(t.analysisId) || t.analysisId === analysisId || clean.some(c => c.alias === t.alias)) return null;
    if (!(await loadTable(t.analysisId))) return null;
    clean.push({ alias: t.alias, analysisId: t.analysisId });
  }
  return writeTableLinks(analysisId, clean);
}
export async function changeTable(analysisId, update) {
  if (!uuid.test(analysisId) || !['attach','detach'].includes(update?.action) || typeof update.alias !== 'string' || !TABLE_ALIAS.test(update.alias)) return null;
  const {action,alias,analysisId:sourceId} = update;
  if (action === 'attach' && (typeof sourceId !== 'string' || !uuid.test(sourceId) || sourceId === analysisId || !(await loadTable(sourceId)))) return null;

  // The local server commits a single alias against the latest file in one synchronous turn.
  const current = tableLinks(analysisId);
  const existing = current.find(t => t.alias === alias);
  if (action === 'detach') return existing ? writeTableLinks(analysisId, current.filter(t => t.alias !== alias)) : current;
  if (existing) return existing.analysisId === sourceId ? current : null;
  if (current.length >= 8) return null;
  return writeTableLinks(analysisId, [...current,{alias,analysisId:sourceId}]);
}
async function loadExtras(analysisId) {
  const out = [];
  for (const t of await readTables(analysisId)) {
    const table = await loadTable(t.analysisId);
    if (table) out.push({ alias: t.alias, table, name: table.name });
  }
  return out;
}

// ── Conversation → analysis (the chat panel). The agent first reads the request and
// decides its size: a plain answer, one analysis cell, a change to a cell this
// conversation made, or a short plan of several cells followed by a summary.
// Every cell is an ordinary notebook cell (same engine as analyze).
const ROUTES = new Set(['answer', 'single', 'plan', 'revise', 'specialist']);
export function validRoute(value, { cellCount, max }) {
  if (!value || typeof value !== 'object' || !ROUTES.has(value.kind)) return null;
  if (value.kind === 'plan') {
    const steps = (Array.isArray(value.steps) ? value.steps : []).map(s => String(s ?? '').trim().slice(0, 300)).filter(Boolean).slice(0, max);
    return steps.length >= 2 ? { kind: 'plan', steps } : steps.length ? { kind: 'single', question: steps[0] } : null;
  }
  if (value.kind === 'specialist') return typeof value.id === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(value.id) ? { kind: 'specialist', id: value.id } : null;
  if (value.kind === 'revise') return Number.isInteger(value.cell) && value.cell >= 1 && value.cell <= cellCount ? { kind: 'revise', cell: value.cell } : null;
  return { kind: value.kind };
}
// ── A specialist through conversation. The agent reads the request (and the settings decided so far) and fills the
// specialist's inputs. What it cannot decide comes back as one short question; when nothing is open the chat shows a
// "이렇게 할게요" card with every value that will be used, and the user runs it there.
// Three kinds of earlier state (prior):
//   picked  — the user chose the specialist on a cell: that cell is the data, nothing else is decided yet
//   asked   — the last turn asked a question: what was decided stays as it is, the reply only fills what is open
//   ready   — a proposal is waiting to be run: the message may change it ("그룹 세 개로"), in words
// A short message that starts with a stop word (\b does not work after Korean letters; the length keeps “취소율을 분석해 줘” out).
const STOP_WORDS = { test: text => text.trim().length <= 12 && /^\s*(그만|취소|됐어|됐습니다|안\s*할래|하지\s*마|중단|stop|cancel)/i.test(text) };
// Values a cell or the source is known to hold in one column (null when that cannot be told).
function knownValues(base, description, column) {
  if (!column) return null;
  if (!base) return description.columns.find(c => c.name === column)?.values ?? null;
  const at = base.r.result.columns.indexOf(column), rows = base.r.result.rows;
  if (at < 0 || rows.length >= 1000) return null;                 // a long preview may not show every value
  return [...new Set(rows.map(row => String(row[at] ?? '')))];
}
// One value checked the way the run would check it; undefined when it cannot be used.
function fitInput(i, v, columns, valuesOf) {
  if (v === undefined || v === null || v === '') return undefined;
  if (i.type === 'columns') { const list = Array.isArray(v) ? v.filter(x => typeof x === 'string' && columns.has(x)).slice(0, 40) : []; return list.length ? list : undefined; }
  if (i.type === 'column') return typeof v === 'string' && columns.has(v) ? v : undefined;
  if (!['string', 'number'].includes(typeof v)) return undefined;
  if (i.type === 'number') return Number.isFinite(Number(v)) ? Number(v) : undefined;
  if (i.type === 'choice') return i.options?.some(o => o.value === String(v)) ? String(v) : undefined;
  if (i.type === 'value' && i.of) { const known = valuesOf(i.of); if (Array.isArray(known) && !known.map(String).includes(String(v))) return undefined; }
  return typeof v === 'string' ? v.slice(0, 200) : v;
}
// Every value the run will really use (what was decided + the defaults that fit this data), and what is still open.
function settle(model, decided, columns, valuesFor) {
  const inputs = {}, used = {}, missing = [];
  const valuesOf = key => valuesFor(inputs[key] ?? used[key]);
  for (const i of model.inputs) {
    const own = fitInput(i, decided[i.key], columns, valuesOf);
    if (own !== undefined) { inputs[i.key] = own; used[i.key] = own; continue; }
    const fallback = fitInput(i, i.default, columns, valuesOf);
    if (fallback !== undefined) used[i.key] = fallback;
    else if (!i.optional) missing.push(i.key);
  }
  return { inputs, used, missing };
}
async function fillSpecialist(model, { question, agent, options, table, description, runs, prior, mayDecline }, emit) {
  emit({ type: 'status', text: `${model.name} 설정을 정하는 중…` });
  const numbered = runs.map((r, i) => ({ r, i }));
  const usable = numbered.filter(({ r }) => r.kind !== 'note' && !r.custom && r.result?.columns?.length);
  const last = [...runs].reverse().find(r => r.custom && r.specialistResult?.id === model.id)?.specialistResult;
  const mode = !prior ? 'new' : prior.ask ? 'asked' : prior.ready ? 'ready' : 'picked';
  // A cell the user named themselves may be any cell with a result (a specialist's own result table too), as in the form.
  const named = prior && typeof prior.cell === 'string';
  const priorCell = named ? numbered.find(({ r }) => r.id === prior.cell && r.kind !== 'note' && r.result?.columns?.length) ?? null : null;
  // The cell this conversation was built on is gone: nothing is run on another table without asking.
  if (named && !priorCell) return { inputs: {}, used: {}, base: null, missing: ['cell'], ask: '앞에서 고른 셀이 지금 노트북에 없습니다. 어느 자료로 할까요? (셀 번호나 “원본 전체”)', note: '', lost: true };
  // An explicit stop while a question or a proposal is open closes it at once.
  if (mode !== 'new' && mode !== 'picked' && STOP_WORDS.test(question)) return { stopped: true };
  let filled = null;
  try {
    const reply = await ask(agent, [
      `[MadBI 전문 에이전트 · ${model.name}] 사용자와 대화로 이 전문 에이전트의 설정을 정한다. JSON 하나만 \`\`\`json 블록으로 답하라. 계산이나 코드는 쓰지 않는다.`,
      `이 전문 에이전트: ${model.summary} (필요: ${model.needs || '설명 없음'})`,
      '설정 항목:\n' + model.inputs.map(i => `- ${i.key}: ${i.label} [${i.type}${i.want ? ', ' + i.want : ''}${i.optional ? ', 선택' : ''}${i.default !== undefined ? ', 기본 ' + i.default : ''}${i.options ? ', 고를 값 ' + i.options.map(o => o.value + '=' + o.label).join('/') : ''}]`).join('\n'),
      `원본 표: ${table.name} · ${description.rowCount}행. 열: ${description.columns.map(c => `${c.name} (${c.type}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ')}`,
      usable.length ? '결과가 있는 셀(쓸 자료로 고를 수 있음):\n' + usable.slice(-20).map(({ r, i }) => `셀 ${i + 1}: ${String(r.title ?? '').slice(0, 60)} · ${r.result.rows.length}행 · 열: ${r.result.columns.slice(0, 30).join(', ')}`).join('\n') : '결과가 있는 셀이 없다(원본만 쓸 수 있음).',
      mode === 'asked' ? `지금까지 정한 것: ${JSON.stringify({ cell: priorCell ? priorCell.i + 1 : null, inputs: prior.inputs ?? {} })}. 바로 전에 사용자에게 “${String(prior.ask).slice(0, 200)}”라고 물었고, 아래 사용자 말은 그 대답이다. 이미 정한 자료와 설정은 바꾸지 말고, 대답으로 비어 있는 설정만 채운다.` : '',
      mode === 'ready' ? `실행을 기다리는 제안: ${JSON.stringify({ cell: priorCell ? priorCell.i + 1 : null, inputs: prior.inputs ?? {} })}. 아래 사용자 말이 이 제안을 고치라는 뜻이면 말한 것만 바꿔서 전체를 다시 답한다.` : '',
      (mode === 'picked' || mode === 'asked') && priorCell ? `쓸 자료는 셀 ${priorCell.i + 1}의 결과로 정해져 있다: ${String(priorCell.r.title ?? '').slice(0, 60)} · ${priorCell.r.result.rows.length}행 · 열: ${priorCell.r.result.columns.slice(0, 30).join(', ')}. 이 열들로 설정을 채운다. 필요한 열이 없으면 다른 셀로 바꾸지 말고 무엇이 없는지 ask에 적는다.` : '',
      mode === 'new' && last ? `이 전문 에이전트를 바로 전에 실행한 설정: ${JSON.stringify({ cell: last.from?.number ?? null, inputs: last.inputs })}. “다시/그대로/이번엔 …만 바꿔”처럼 이어지는 요청이면 이 설정에서 말한 것만 바꾼다.` : '',
      '답 형식: {"cell": 셀 번호 또는 null(원본 전체), "inputs": {설정 키: 값}, "ask": "꼭 필요한데 정할 수 없는 설정이 있을 때만, 그 가운데 하나에 대해 사용자에게 할 질문 한 문장(쉬운 말, 열 이름 대신 뜻으로)", "note": "무엇으로 실행하려는지 사용자에게 한 줄"}',
      mayDecline ? '아래 사용자 말이 이 전문 에이전트와 상관없는 새 요청이면(표를 다듬거나 새 셀·차트를 만들라는 요청, 일반 질문, 그만두겠다는 말) {"general": true} 하나만 답한다.' : '',
      '규칙: column 값은 고른 자료(cell이면 그 셀의 열, null이면 원본의 열)에 실제로 있는 열 이름만. columns는 열 이름 배열. 대상 이름 같은 값은 자료에 실제로 있는 것만. 확실하지 않은 항목은 넣지 않는다(지어내지 않는다). 요청에 맞게 미리 다듬은 셀이 있으면 그 셀을 고른다. 원본에 특정 대상·기간만 남기는 일은 이 전문 에이전트가 하지 못하므로, 그런 셀이 없으면 note에 “먼저 …만 남긴 셀이 필요합니다”라고 적는다.',
      `사용자 말: ${question.trim()}`,
    ].filter(Boolean).join('\n'), options);
    filled = extractJson(reply.text);
  } catch (error) { if (error.user) throw error; }
  if (emit.cancelled?.()) throw Object.assign(Error('사용자가 중단했습니다.'), { user: true });
  if (mayDecline && filled?.general === true) return { general: true };
  const given = filled?.inputs && typeof filled.inputs === 'object' ? filled.inputs : {};
  const kept = prior?.inputs && typeof prior.inputs === 'object' ? prior.inputs : {};
  // Data: fixed once the user picked a cell or a question was asked; a waiting proposal may be moved by the user's words.
  const chosen = Number.isInteger(filled?.cell) ? usable.find(({ i }) => i === filled.cell - 1) ?? numbered.find(({ r, i }) => i === filled.cell - 1 && r.kind !== 'note' && r.result?.columns?.length) ?? null : null;
  const base = mode === 'picked' || mode === 'asked' ? priorCell : mode === 'ready' ? (filled && 'cell' in filled ? chosen : priorCell) : chosen;
  const columns = new Set(base ? base.r.result.columns : description.columns.map(c => c.name));
  // asked: what was decided wins and the reply only fills the rest. ready: the reply changes what it names. picked/new: the reply.
  const decided = mode === 'asked' ? { ...given, ...kept } : mode === 'ready' ? { ...kept, ...given } : given;
  const { inputs, used, missing } = settle(model, decided, columns, column => knownValues(base, description, column));
  // The reply could not be read: nothing is proposed on defaults alone.
  if (!filled) return { inputs, used, base, missing: missing.length ? missing : ['request'], ask: '요청을 정확히 읽지 못했어요. 무엇을 하고 싶은지 한 번만 더 말해 주세요.', note: '', unread: true };
  const label = key => model.inputs.find(i => i.key === key)?.label ?? key;
  let askText = '';
  if (missing.length) {
    askText = String(filled.ask ?? '').trim().slice(0, 300);
    const cut = askText.search(/[?？]/); if (cut >= 0) askText = askText.slice(0, cut + 1);      // one question at a time
    askText ||= `‘${label(missing[0])}’ 항목을 정해 주세요.`;
  }
  return { inputs, used, base, missing, ask: askText, note: String(filled.note ?? '').slice(0, 300), unread: false };
}
function emitSpecialist(emit, model, f) {
  // shown: every value the run will use, own choices and the defaults that fit (what the user approves with 실행)
  const shown = model.inputs.filter(i => i.key in (f.used ?? {})).map(i => ({ label: i.label, value: Array.isArray(f.used[i.key]) ? f.used[i.key].join(', ') : String(f.used[i.key]), ...(i.key in f.inputs ? {} : { byDefault: true }) })).slice(0, 30);
  emit({ type: 'route', kind: 'specialist', id: model.id, name: model.name, summary: model.summary, mode: true, inputs: f.inputs, cell: f.base?.r.id ?? null,
    cellNumber: f.base ? f.base.i + 1 : null, note: f.note, unread: Boolean(f.unread), missing: f.missing, ask: f.ask, shown,
    labels: Object.fromEntries(model.inputs.map(i => [i.key, i.label])) });
}

export async function converse(analysisId, { question, agent, model, effort, madeIds = [], count = 4, share, specialist, pending }, emit) {
  if (typeof question !== 'string' || !question.trim() || question.length > 2000 || !AGENTS.has(agent))
    throw Object.assign(Error('질문과 에이전트를 확인해 주세요.'), { user: true });
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const max = Math.min(5, Math.max(2, Number(count) || 4));
  const description = limitShare(await describeTable(table), share);
  const runs = await listRuns(analysisId);
  const made = new Set(Array.isArray(madeIds) ? madeIds.filter(id => typeof id === 'string') : []);
  const cellLines = runs.map((r, i) => r.kind === 'note' ? null : `셀 ${String(i + 1).padStart(2, '0')}${made.has(r.id) ? ' (이 대화에서 만듦)' : ''}: ${String(r.title ?? '').slice(0, 80)} — ${String(r.question ?? '').slice(0, 120)}`).filter(Boolean);
  const options = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' };
  // Custom second-layer specialists the agent may point to (it proposes; the user confirms inputs and runs).
  const models = await (await import('./specialists.server.mjs')).customSpecialists().catch(() => []);
  // Specialist mode: the user switched one specialist on, so every request goes to it. The agent only turns the words
  // into that specialist's inputs (which table, which columns, how far); the user still sees them before anything runs.
  // A specialist conversation in progress (a question was asked, a proposal is waiting, or the user picked it on a cell).
  const held = pending && typeof pending === 'object' && typeof pending.id === 'string' ? models.find(m => m.id === pending.id) : null;
  // Specialist mode: the user switched one specialist on. The agent turns the words into its settings; a request that is
  // not for this specialist (preparing a table, a chart, a question) goes on to the ordinary routing below.
  const pinned = held ?? (typeof specialist === 'string' ? models.find(m => m.id === specialist) : null);
  if (pinned) {
    const picked = held && !pending.ask && !pending.ready;      // chosen just now (on a cell or from the menu): there is nothing to decline
    const filled = await fillSpecialist(pinned, { question, agent, options, table, description, runs, prior: held && (pending.cell || pending.ask || pending.ready) ? pending : null, mayDecline: !picked }, emit);
    if (filled.stopped) { emit({ type: 'route', kind: 'specialist-stop', name: pinned.name }); return { kind: 'answer', runs: [] }; }
    if (!filled.general) { emitSpecialist(emit, pinned, filled); return { kind: 'specialist', runs: [] }; }
  }
  emit({ type: 'status', text: '요청을 읽는 중…' });
  let route = null;
  try {
    const reply = await ask(agent, [
      '[MadBI 대화 → 분석] 사용자가 데이터 분석 대화창에 아래 요청을 보냈다. 어떻게 처리할지 정해 JSON 하나만 ```json 블록으로 답하라. 분석 코드는 지금 쓰지 않는다.',
      `표: ${table.name} · ${description.rowCount}행. 열: ${description.columns.map(c => `${c.name} (${c.type}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ')}`,
      cellLines.length ? '지금 노트북의 셀:\n' + cellLines.slice(-30).join('\n') : '지금 노트북에 셀이 없다.',
      '종류:',
      '- {"kind":"single"} — 구체적인 분석 요청 하나(표·차트·수치 하나로 답할 수 있음). 데이터로 계산해야 답할 수 있는 질문은 모두 여기에 넣는다.',
      `- {"kind":"plan","steps":["요청1","요청2"]} — “매출 분석해 줘”처럼 넓은 요청. 서로 다른 관점의 구체적인 분석 요청 2~${max}개로 나눈다(각 60자 이내 한국어, 각각 차트나 표 하나가 나오게, 사용자가 말한 범위·조건은 모든 단계에 유지).`,
      '- {"kind":"revise","cell":번호} — 이미 있는 셀 하나를 고치라는 요청일 때만(“분기별로 바꿔줘”, “상위 5개만”, “막대로”, “색을 바꿔”, “셀 3을 고쳐”). 번호 없이 “그거/방금 것을 바꿔”면 ‘이 대화에서 만듦’ 표시가 있는 마지막 셀이다. 고칠 셀이 없으면 single. 앞 셀의 결과를 “써서/바탕으로/그 표로” 새 표나 새 차트를 만들라는 요청, “새 셀로/새로/추가로/따로”가 들어간 요청, 앞 셀과 다른 지표·다른 질문은 고치기가 아니라 single이다(앞 셀은 그대로 남아야 한다). 헷갈리면 single.',
      '- {"kind":"answer"} — 계산이 필요 없는 질문(용어·방법 설명, 인사, 앱 사용법, 이미 나온 결과에 대한 의견).',
      ...(models.length ? ['- {"kind":"specialist","id":"아래 id"} — 아래 전문 에이전트 가운데 하나가 이 요청에 딱 맞고, 이 표에 필요한 열이 있을 때만. 일반 SQL로 답할 수 있으면 single을 쓴다.',
        ...models.map(m => `  · ${m.id}: ${m.name} — 담당: ${m.role || m.when || m.summary}${m.examples.length ? ` 예: ${m.examples.map(e => `“${e}”`).join(', ')}` : ''} (필요: ${m.needs || '설명 없음'})`)] : []),
      `사용자 요청: ${question.trim()}`,
    ].join('\n'), options);
    route = validRoute(extractJson(reply.text), { cellCount: runs.length, max });
  } catch (error) { if (emit.cancelled?.()) throw error; }
  if (route?.kind === 'revise' && runs[route.cell - 1]?.kind === 'note') route = null;
  if (route?.kind === 'specialist' && !models.some(m => m.id === route.id)) route = null;
  route ??= { kind: 'single' };   // unreadable decision: treat it as one analysis
  if (route.kind === 'specialist') {
    const model = models.find(m => m.id === route.id);
    emitSpecialist(emit, model, await fillSpecialist(model, { question, agent, options, table, description, runs, prior: null, mayDecline: false }, emit));
    return { kind: 'specialist', runs: [] };
  }
  emit({ type: 'route', kind: route.kind, ...(route.kind === 'revise' ? { runId: runs[route.cell - 1].id } : {}) });
  if (route.kind === 'answer') return { kind: 'answer', runs: [] };
  if (route.kind === 'revise') {
    const target = runs[route.cell - 1];
    // The cell's own agent revises it (its session knows the cell); another agent's model name would not fit it.
    const same = target.agent === agent;
    const proposed = await proposeRevision(analysisId, target.id, { instruction: question.trim(), ...(same ? { model, effort } : {}), share }, emit);
    if (emit.cancelled?.()) { await resolveRevision(analysisId, target.id, 'discard'); throw Object.assign(Error('사용자가 중단했습니다.'), { user: true }); }
    // Applied at once only when this conversation made the cell and the new code ran. Otherwise the
    // change stays a proposal on the cell (적용/취소 in the notebook) and the cell keeps its result.
    const broken = !proposed.pending?.result || proposed.pending.outputs?.some(o => !o.ok);
    const hold = broken ? 'failed' : !made.has(target.id) ? 'other' : null;
    if (hold) { emit({ type: 'run', run: proposed, proposed: hold }); return { kind: 'revise', runs: [proposed] }; }
    const run = await resolveRevision(analysisId, target.id, 'apply');
    emit({ type: 'run', run, revised: true });
    return { kind: 'revise', runs: [run] };
  }
  if (route.kind === 'single') {
    const run = await analyze(analysisId, { question: route.question ?? question, agent, model, effort, share }, emit);
    emit({ type: 'run', run });
    return { kind: 'single', runs: [run] };
  }
  emit({ type: 'questions', questions: route.steps });
  const done = [];
  let saved = 0;
  for (const [i, step] of route.steps.entries()) {
    const tag = `(${i + 1}/${route.steps.length}) `;
    try {
      const run = await analyze(analysisId, { question: step, agent, model, effort, share },
        Object.assign(e => emit(e.type === 'status' ? { ...e, text: tag + e.text } : e), { cancelled: emit.cancelled }));
      // A cell whose code failed is saved (the error shows on it) but is not evidence for the summary.
      const failed = !run.result || run.outputs?.some(o => !o.ok);
      if (!failed) done.push(run);
      saved += 1;
      emit({ type: 'run', run, step: i, ...(failed ? { failed: true } : {}) });
    } catch (error) {
      if (emit.cancelled?.()) throw error;
      emit({ type: 'skipped', step: i, question: step, message: error.user ? error.message : '실행 실패' });
    }
  }
  if (!saved) throw Object.assign(Error('계획한 분석을 하나도 실행하지 못했습니다.'), { user: true });
  if (done.length > 1) {
    emit({ type: 'status', text: '결과를 종합하는 중…' });
    try {
      const all = await listRuns(analysisId), ids = new Set(done.map(r => r.id));
      const facts = notebookFacts(all, { rows: 8, answer: 600 }).filter(c => ids.has(all[c.번호 - 1]?.id));
      const reply = await ask(agent, [
        `[MadBI 종합] 사용자의 요청 “${question.trim()}”에 대해 아래 분석 셀들을 실행했다. 이 결과만 근거로 종합해 한국어로 답하라.`,
        ...(done.length < route.steps.length ? [`계획 ${route.steps.length}단계 중 ${done.length}단계만 결과가 있다. 첫 문장에서 그 사실을 밝히고, 결과가 없는 단계는 추측하지 않는다.`] : []),
        '형식: 한 문장 결론, 이어서 핵심 발견 3~5개 목록(각 항목 끝에 근거 셀을 “(셀 03)”처럼 표시), 마지막에 더 확인해 볼 것 1~2개. 결과에 없는 숫자는 쓰지 않는다. 코드 블록 없이.',
        ...facts.map(c => JSON.stringify(c)),
      ].join('\n'), options);
      emit({ type: 'summary', text: reply.text.trim() });
    } catch (error) { if (emit.cancelled?.()) throw error; emit({ type: 'summary', text: '' }); }
  }
  return { kind: 'plan', runs: done };
}

// ── Code help (the centre's code editors): a question about the code being edited.
// The answer is words, optionally with replacement code for one step; nothing is run or saved.
// The thread keeps its own agent session, apart from the notebook's analysis session.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,79}$/;
export async function codeHelp(analysisId, { runId, steps, question, session, agent, model, effort }) {
  if (typeof question !== 'string' || !question.trim() || question.length > 2000 || !AGENTS.has(agent) ||
      !Array.isArray(steps) || !steps.length || steps.length > 6 ||
      steps.some(s => !s || !['sql', 'python'].includes(s.language) || typeof s.code !== 'string' || s.code.length > 20000) ||
      (session != null && (typeof session !== 'string' || !SESSION_ID.test(session))))
    throw Object.assign(Error('질문과 코드를 확인해 주세요.'), { user: true });
  const table = await cellTable(analysisId);
  if (!table) throw Object.assign(Error('이 분석의 원본 표를 찾을 수 없습니다.'), { user: true });
  const options = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat', ...(session ? { session } : {}) };
  const code = steps.map((s, i) => `${i + 1}단계 (${s.language === 'sql' ? 'SQL' : 'Python'}):\n${s.code}`).join('\n');
  let prompt;
  if (session) prompt = `[지금 편집칸의 코드]\n${code}\n\n질문: ${question.trim()}`;
  else {
    const description = await describeTable(table);
    const runs = await listRuns(analysisId), run = runId ? runs.find(r => r.id === runId) : null;
    const failed = run?.outputs?.find(o => !o.ok);
    const params = await readParams(analysisId);
    prompt = [
      '[MadBI 코드 도우미] 사용자가 분석 셀의 코드를 직접 고치면서 묻는다. 한국어로 짧고 정확하게 답하라.',
      '실행 환경: SQL은 DuckDB. 원본 표는 data, 앞 셀 결과는 cell_01…, 직전 단계 결과는 prev, 추가 표는 t_이름, 파라미터는 {{이름}}. Python은 pandas — 입력 df(직전 결과 또는 원본), cells["cell_01"], params["이름"], 결과 표는 result 변수에 넣는다. 파일·네트워크는 막혀 있다.',
      `표 data: ${description.rowCount}행. 열: ${description.columns.map(c => `${c.name} (${c.type}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ')}`,
      `앞 5행: ${JSON.stringify(description.sample.rows.slice(0, 5))}`,
      ...(params.length ? [paramLine(params)] : []),
      ...(run ? [`셀 제목: ${run.title}`, failed ? `마지막 실행: ${failed.index + 1}단계 실패 — ${failed.error}` : run.result ? '마지막 실행 결과(앞부분, 저장된 코드 기준):\n' + preview(run.result) : '마지막 실행 결과: 없음'] : ['새로 쓰는 코드 셀이다(아직 실행 전).']),
      '규칙: 설명만 물으면 설명만 한다. 코드를 바꿔야 하면 바꿀 단계의 코드 전체를 ```sql 또는 ```python 블록 하나로 주고, 블록 바로 앞 줄에 “N단계:”라고 쓴다(사용자가 버튼으로 편집칸에 넣는다). 한 답에 블록은 단계당 하나. 결과 값은 실행해 봐야 알 수 있으므로 지어내지 않는다.',
      `[지금 편집칸의 코드]\n${code}`,
      `질문: ${question.trim()}`,
    ].join('\n');
  }
  const reply = await ask(agent, prompt, options);
  const text = String(reply.text ?? '').trim();
  if (!text) throw Object.assign(Error('에이전트가 답하지 않았습니다.'), { user: true });
  return { text: text.slice(0, 20000), session: reply.session ?? null };
}

// Inputs of a specialist run, checked against its declaration and the table's columns.
function specialistInputs(spec, inputs, columns) {
  const given = {};
  for (const input of spec.inputs) {
    const value = inputs?.[input.key] ?? input.default;
    if (input.type === 'columns') {
      const list = (Array.isArray(value) ? value : []).filter(c => columns.includes(c)).slice(0, 40);
      if (!list.length && !input.optional) throw Object.assign(Error(`‘${input.label}’에서 열을 하나 이상 골라 주세요.`), { user: true });
      given[input.key] = list; continue;
    }
    if (value === undefined || value === '') { if (input.optional) continue; throw Object.assign(Error(`‘${input.label}’을(를) 정해 주세요.`), { user: true }); }
    // An optional column that was only filled in by its default simply does not apply to a table without that column.
    if (input.type === 'column' && !columns.includes(value) && input.optional && (inputs?.[input.key] === undefined || inputs?.[input.key] === '')) continue;
    if (input.type === 'column' && !columns.includes(value)) throw Object.assign(Error(`‘${input.label}’: 쓸 자료에 ${value} 열이 없습니다.`), { user: true });
    if (input.type === 'number' && !Number.isFinite(Number(value))) throw Object.assign(Error(`‘${input.label}’은(는) 숫자여야 합니다.`), { user: true });
    if (input.type === 'choice' && !input.options?.some(o => o.value === String(value))) throw Object.assign(Error(`‘${input.label}’ 값을 확인해 주세요.`), { user: true });
    given[input.key] = input.type === 'number' ? Number(value) : String(value).slice(0, 200);
  }
  return given;
}
// A built-in specialist chosen in the header: make the cell it works on (a plain SQL view of the chosen
// columns), then run it there exactly as if it had been approved on that cell.
export async function runBuiltinSpecialist(analysisId, { id, inputs, agent }) {
  const { BUILTIN } = await import('./specialists.server.mjs');
  const spec = BUILTIN.find(s => s.id === id);
  const table = await cellTable(analysisId);
  if (!spec || !table) throw Object.assign(Error('전문 에이전트나 원본 표를 찾을 수 없습니다.'), { user: true });
  const columns = (await describeTable(table)).columns.map(c => c.name);
  const v = specialistInputs(spec, inputs, columns);
  const q = name => '"' + String(name).replaceAll('"', '""') + '"';
  const code = id === 'stattest' ? `SELECT ${q(v.groupColumn)}, ${q(v.valueColumn)}\nFROM data\nWHERE ${q(v.groupColumn)} IS NOT NULL AND ${q(v.valueColumn)} IS NOT NULL`
    : id === 'correlation' ? `SELECT ${v.columns.map(q).join(', ')}\nFROM data`
    : id === 'regression' ? `SELECT ${q(v.inputColumn)}, ${q(v.valueColumn)}\nFROM data`
    : id === 'contribution' ? `SELECT CAST(${q(v.timeColumn)} AS DATE) AS ${q(v.timeColumn)}, ${q(v.groupColumn)}, SUM(${q(v.valueColumn)}) AS ${q(v.valueColumn)}\nFROM data GROUP BY ALL ORDER BY 1, 2`
    : `SELECT CAST(${q(v.timeColumn ?? v.inputColumn)} AS DATE) AS ${q(v.timeColumn ?? v.inputColumn)}, SUM(${q(v.valueColumn)}) AS ${q(v.valueColumn)}\nFROM data GROUP BY ALL ORDER BY 1`;
  const cell = await createManual(analysisId, { language: 'sql', code, agent: AGENTS.has(agent) ? agent : 'claude' });
  if (!cell.result) { await deleteRun(analysisId, cell.id).catch(() => {});
    throw Object.assign(Error(`${spec.name}에 쓸 표를 만들지 못했습니다. 고른 열의 종류(날짜·숫자)를 확인해 주세요: ${String(cell.outputs?.find(o => !o.ok)?.error ?? '결과 없음').slice(0, 160)}`), { user: true }); }
  try { return await runSpecialist(analysisId, cell.id, { name: id, ...v }); }
  catch (error) { await deleteRun(analysisId, cell.id).catch(() => {}); throw error; }
}
// ── Custom specialists (lib/specialists.server.mjs): run on the whole source table, saved as a cell
// of their own. The code is the specialist's; the first-layer agent only explains the returned result.
export async function runCustomSpecialist(analysisId, { id, inputs, agent, model, effort, cell }, emit = () => {}) {
  const { readSpecialist, specialistStep, validOutput, readExperience, addExperience } = await import('./specialists.server.mjs');
  const spec = await readSpecialist(String(id ?? ''));
  const source = await cellTable(analysisId);
  if (!spec || !source) throw Object.assign(Error('전문 에이전트나 원본 표를 찾을 수 없습니다.'), { user: true });
  // Input: the whole source, or — the usual order of work — the full result of a cell that already
  // cleaned and shaped the data (SQL/Python written by the first-layer agent or by hand).
  let table = source, description, from = null;
  if (cell) {
    const all = await listRuns(analysisId), at = all.findIndex(r => r.id === cell), base = all[at];
    if (!base || base.kind === 'note' || !base.result) throw Object.assign(Error('입력으로 쓸 셀의 결과가 없습니다.'), { user: true });
    const full = base.steps?.length ? await fullResult(analysisId, cell) : base.result;
    if (!full?.rows?.length) throw Object.assign(Error('입력으로 쓸 셀의 결과를 다시 계산하지 못했습니다.'), { user: true });
    // Never compute on a cut-off table as if it were the whole result.
    if (full.truncated) throw Object.assign(Error(`셀 결과가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘어 일부만으로 계산하게 됩니다. SQL로 먼저 집계하거나 행을 줄인 셀을 만들어 그 결과로 실행해 주세요.`), { user: true });
    table = { name: `셀 ${String(at + 1).padStart(2, '0')} 결과`, sourceId: source.sourceId, columns: full.columns, rows: full.rows };
    description = { rowCount: full.rows.length, columns: full.columns.map(name => ({ name })) };
    from = { id: cell, number: at + 1, title: String(base.title ?? '').slice(0, 80), rows: full.rows.length };
  } else description = await describeTable(table);
  const columns = description.columns.map(c => c.name);
  const given = specialistInputs(spec, inputs, columns);
  // What this specialist learned on earlier runs travels in with the inputs (the sandbox cannot read files).
  const step = specialistStep(spec, spec.experience ? { ...given, _experience: await readExperience(spec.id) } : given);
  emit({ type: 'status', text: `${spec.name} 실행 중…` });
  const started = Date.now();
  // One specialist is computed by the local Timestral engine instead of the analysis sandbox: it gets the same full table.
  const byEngine = spec.id === 'sequence-forecast' && spec.origin === 'bundled';
  const executed = await runSteps(table, [{ language: 'sql', purpose: cell ? '셀 결과 전체' : '원본 전체', code: 'SELECT * FROM data' },
    ...(byEngine ? [] : [{ language: 'python', purpose: spec.name, code: step }])], { params: await readParams(analysisId), finalLimit: PASS_LIMIT });
  const failed = executed.outputs.find(o => !o.ok);
  if (failed) throw Object.assign(Error(`${spec.name} 실행 실패: ${failed.error}`), { user: true });
  let output = null, learned = null;
  if (byEngine) {
    if (executed.final.truncated) throw Object.assign(Error(`표가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘습니다. 필요한 대상·기간만 남긴 셀을 만들어 그 결과로 실행해 주세요.`), { user: true });
    const { sequenceForecast } = await import('./timestral-specialist.server.mjs');
    output = validOutput(await sequenceForecast({ columns: executed.final.columns, rows: executed.final.rows }, given));
  } else
  try { const raw = JSON.parse(executed.final.rows[0][0]); output = validOutput(raw); learned = raw.learned ?? null; } catch {}
  if (!output) throw Object.assign(Error(`${spec.name}이(가) 정해진 모양의 결과를 돌려주지 않았습니다.`), { user: true });
  const main = output.tables[0] ?? null, picture = output.charts[0] ?? null;
  const run = { id: randomUUID(), analysisId, createdAt: Date.now(), question: from ? `전문 에이전트 · ${spec.name} · 셀 ${String(from.number).padStart(2, '0')}(${from.title})의 결과로` : `전문 에이전트 · ${spec.name} · 원본 전체로`, title: output.simple?.title || spec.name,
    agent: AGENTS.has(agent) ? agent : 'claude', model: null, custom: true, manual: true, sourceId: table.sourceId, rows: description.rowCount, wikiUsed: [], freshSession: true,
    steps: [], outputs: [], note: '', chart: noChart(), result: main ? { columns: main.columns, rows: main.rows } : null,
    specialistResult: { kind: 'custom', id: spec.id, name: spec.name, version: spec.version, model: spec.kind === 'model', origin: spec.origin, inputs: given, from, ms: Date.now() - started, ...output, picture: picture ? 0 : null } };
  if (AGENTS.has(agent)) {
    emit({ type: 'status', text: '결과를 해석하는 중…' });
    try {
      const reply = await ask(agent, [
        `[MadBI 전문 에이전트 결과 해석] ‘${spec.name}’(${spec.summary})을 이 Mac에서 실행한 결과다. 이 결과만 근거로 한국어 3문장 이내로, 통계를 모르는 사람도 아는 쉬운 말로 설명하라(전문 용어·방법 이름 나열 금지).`,
        '숫자는 결과에 있는 것만 쓴다. 범위가 0을 포함하면 “차이가 확실하지 않다”고 분명히 말한다. 가정과 한계를 마지막 문장에 한 번 언급한다. 원인(의도·전술 등)은 이 자료로 판단할 수 없다고 본다. 코드 블록 없이.',
        JSON.stringify({ 입력: given, 숫자: output.stats, 검증: output.validation, 가정: output.assumptions, 주의: output.notes,
          표_앞부분: main ? { 열: main.columns, 행: main.rows.slice(0, 12), 전체행수: main.rows.length } : null }),
      ].join('\n'), { ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode: agent === 'antigravity' ? 'plan' : 'chat' });
      run.specialistAnswer = reply.text.trim();
    } catch (error) { run.answerError = error.message; }
  }
  if (emit.cancelled?.()) throw Object.assign(Error('사용자가 중단했습니다.'), { user: true });
  // A finished run adds to the specialist's experience (what won on this kind of data).
  if (spec.experience && learned) run.specialistResult.experience = await addExperience(spec.id, learned, from ? `${source.name} · ${from.title}` : source.name).catch(() => 0);
  await save(analysisId, run);
  // Run on a cell's result: the new cell sits right below that cell in the notebook.
  if (from) { const ids = (await listRuns(analysisId)).map(r => r.id).filter(i => i !== run.id); ids.splice(ids.indexOf(cell) + 1, 0, run.id); await saveOrder(analysisId, ids); }
  return run;
}
