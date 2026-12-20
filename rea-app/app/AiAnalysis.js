'use client';

import {formatNumber, formatSpec, formatCell} from '../lib/number-format.mjs';
import {formatsOf, useNumberPrefs} from './useNumberPrefs';
import PdfExport from './PdfExport';
import RoundRefresh from './RoundRefresh';
import RoundComparison from './RoundComparison';
import {ParamControl, paramFromDraft} from './ParamControls';
import TableTools from './TableTools';
import SourceFilters from './SourceFilters';
import Snapshots from './Snapshots';
import EvalSuite, {EvalButton} from './EvalSuite';
import {applyTableView} from '../lib/table-view.mjs';
import RoundSettings, {postComparison} from './RoundSettings';

import PatternChart, {patternNames} from './PatternChart';
import SaveChart from './SaveChart';
import Icon from './Icon';
import {CHART_TYPES, isDistributionChart, isExtendedChart, isSingleValueChart, MAX_BINS, MIN_BINS, numericChartColumns} from '../lib/chart-config.mjs';
import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
import {AgentMark, modelsFor, EFFORT_LABEL} from './AgentChat';
import {AnomalyChart, CorrelationGrid, ForecastChart, ResultChart, WaterfallChart} from './AnalysisChart';
import {formatContribution} from '../lib/contribution-format.mjs';
import ContextMeter, {contextLevel} from './ContextMeter';
import Dashboard, {snapshot} from './Dashboard';
import {Markdown} from './Markdown';
import {clearUndo, dropUndo, pushUndo, rememberSaved, savedSignature, signature, toast, undoLast, work} from './work-state';

// Centre of the workbench: ask in plain language → the chosen agent writes
// SQL / Python steps → MadBI runs them here → chart, table and the agent's
// reading of the real result. Specialists (Timestral) run only after the
// user approves the proposed plan.
const AGENT_NAMES = {codex:'Codex', claude:'Claude Code', antigravity:'Antigravity'};
import { skippedNote, toUtf8Csv } from '../lib/csv-file.client';
import PipelineFlow from './PipelineFlow';
import DataPipeline from './DataPipeline';
import { openWorkbook, sheetToCsvFile } from '../lib/xlsx-read.client';
import { maxBytes, maxLargeBytes } from '../lib/csv-policy';
const json = (url, init) => fetch(url,{cache:'no-store',...init}).then(async r=>{
  const body = await r.json().catch(()=>null);
  if (!r.ok) throw Error(body?.error || '요청 실패');
  return body;
});

// Click a header to sort (ascending → descending → original order).
function compareCells(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ko', {numeric:true});
}
// tones[row][col] (from the table tools) colours a cell: {scale:0…1} or {tone:'red'…}; totals is a footer row.
const toneStyle = t => t?.scale !== undefined ? {background:`color-mix(in srgb, var(--accent) ${Math.round(8 + t.scale * 34)}%, transparent)`} : undefined;
// A title the user can rename: double click, type, Enter (Esc cancels).
export function EditableTitle({value, onSave, label = '제목', as:Tag = 'h2'}) {
  const [draft,setDraft] = useState(null);
  const done = keep => { const text = (draft ?? '').replace(/\s+/g, ' ').trim(); setDraft(null); if (keep && text && text !== value) onSave(text); };
  if (draft === null) return <Tag className="editable-title" title="두 번 눌러 이름 바꾸기" onDoubleClick={()=>setDraft(value ?? '')}>{value}</Tag>;
  return <Tag className="editable-title is-editing"><input autoFocus aria-label={label} value={draft} maxLength={120} onChange={e=>setDraft(e.target.value)}
    onBlur={()=>done(true)} onKeyDown={e=>{ if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); done(true); } if (e.key === 'Escape') done(false); }}/></Tag>;
}
// Notebook-wide switches kept on this Mac: hide every chart, every result table, the source preview table.
function HideSwitches() {
  const [off,setOff] = useState({charts:false, tables:false, source:false});
  useEffect(()=>{ try { setOff({charts:localStorage.getItem('madbi-hide-charts') === '1', tables:localStorage.getItem('madbi-hide-tables') === '1', source:localStorage.getItem('madbi-hide-source') === '1'}); } catch {} },[]);
  useEffect(()=>{ document.body.classList.toggle('hide-charts', off.charts); document.body.classList.toggle('hide-tables', off.tables); document.body.classList.toggle('hide-source', off.source);
    return ()=>{ document.body.classList.remove('hide-charts', 'hide-tables', 'hide-source'); }; },[off]);
  const flip = key => setOff(o=>{ const next = {...o, [key]:!o[key]}; try { next[key] ? localStorage.setItem('madbi-hide-'+key, '1') : localStorage.removeItem('madbi-hide-'+key); } catch {} return next; });
  return <><button type="button" className="link small-link notebook-export" aria-pressed={off.charts} onClick={()=>flip('charts')}>{off.charts ? '차트 보이기' : '차트 숨기기'}</button>
    <button type="button" className="link small-link notebook-export" aria-pressed={off.tables} title="셀마다 아래에 나오는 결과 표를 모두 숨깁니다(차트·해석은 그대로)" onClick={()=>flip('tables')}>{off.tables ? '결과 표 보이기' : '결과 표 숨기기'}</button>
    <button type="button" className="link small-link notebook-export" aria-pressed={off.source} onClick={()=>flip('source')}>{off.source ? '원본 표 보이기' : '원본 표 숨기기'}</button></>;
}
// Rounds, parameters and extra tables: needed now and then, so they wait behind one line and open by themselves once in use.
function SetupBox({auto, children}) {
  const [open,setOpen] = useState(null);   // null = follow `auto`
  useEffect(()=>{ const show = ()=>setOpen(true); window.addEventListener('madbi:add-data', show);
    const drop = e => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) setOpen(true); }; window.addEventListener('drop', drop, true);
    return ()=>{ window.removeEventListener('madbi:add-data', show); window.removeEventListener('drop', drop, true); }; },[]);
  const shown = open ?? auto;
  return <div className={'setup-box' + (shown ? ' is-open' : '')}>
    <button type="button" className="link small-link setup-toggle" aria-expanded={shown} onClick={()=>setOpen(!shown)}>{shown ? '▾' : '▸'} 자료 설정 <small>새 파일로 갱신 · 파라미터 · 추가 표</small></button>
    <div hidden={!shown}>{children}</div></div>;
}
function Table({result, csvHref, extra, tones, totals, display, formatNumber:own, storeKey = null}) {
  // A column with its own format (table tools) is written that way; the rest follow Settings.
  const written = (v, j) => display?.[j] ? formatSpec(v, display[j]) : own ? own(v) : formatCell(v, result.columns[j]);
  const [sort,setSort] = useState(null);
  // Column widths the user dragged (by column name); kept on this Mac per cell.
  const [widths,setWidths] = useState({});
  useEffect(()=>{ if (!storeKey) return; try { const saved = JSON.parse(window.localStorage.getItem('madbi-colw-' + storeKey) ?? 'null'); setWidths(saved && typeof saved === 'object' ? saved : {}); } catch { setWidths({}); } },[storeKey]);
  const keep = next => { if (storeKey) try { Object.keys(next).length ? window.localStorage.setItem('madbi-colw-' + storeKey, JSON.stringify(next)) : window.localStorage.removeItem('madbi-colw-' + storeKey); } catch {} };
  if (!result?.columns?.length) return null;
  const grip = (event, name) => { event.preventDefault(); event.stopPropagation();
    const from = event.currentTarget.parentElement.getBoundingClientRect().width, start = event.clientX; let last = null;
    const move = e => { const w = Math.max(44, Math.min(1200, Math.round(from + e.clientX - start))); setWidths(now => (last = {...now, [name]:w})); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('col-resizing'); if (last) keep(last); };
    document.body.classList.add('col-resizing'); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up); };
  const fit = (event, name) => { event.stopPropagation(); setWidths(now => { const {[name]:_, ...rest} = now; keep(rest); return rest; }); };
  const sized = j => { const w = widths[result.columns[j]]; return w ? {width:w, minWidth:w, maxWidth:w} : undefined; };
  const order = result.rows.map((_, i) => i);
  if (sort) order.sort((x, y) => sort.dir * compareCells(result.rows[x][sort.col], result.rows[y][sort.col]));
  const shownOrder = order.slice(0, 200);
  const rows = shownOrder.map(i => result.rows[i]);
  return <div className="grid result-table"><table>
    <thead><tr>{result.columns.map((c,i)=><th key={c} className={'sortable' + (typeof result.rows.find(r=>r[i] !== null)?.[i] === 'number' ? ' num' : '')} title={c + ' · 눌러서 정렬'} style={sized(i)}
      aria-sort={sort?.col === i ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
      onClick={()=>setSort(s=>s?.col === i ? (s.dir === 1 ? {col:i, dir:-1} : null) : {col:i, dir:1})}>
      {c}{sort?.col === i ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
      <i className="col-grip" role="separator" aria-orientation="vertical" aria-label={c + ' 칸 너비 조절'} title="끌어서 칸 너비 조절 · 두 번 누르면 원래대로"
        onMouseDown={e=>grip(e, c)} onClick={e=>e.stopPropagation()} onDoubleClick={e=>fit(e, c)}/></th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>{ const t = tones?.[shownOrder[i]]?.[j];
      const text = v === null ? null : typeof v === 'number' ? written(v, j) : String(v).replace(/^(\d{4}-\d{2}-\d{2})[ T]00:00:00(?:\.0+)?$/, '$1');
      return <td key={j} className={[typeof v === 'number' ? 'num' : '', t?.tone ? 'tone-' + t.tone : ''].join(' ').trim() || undefined} style={{...toneStyle(t), ...sized(j)}}
        title={typeof v === 'string' && v.length > 18 ? v.slice(0, 600) : undefined}>
      {v === null ? <span className="null">NULL</span> : text}</td>; })}</tr>)}</tbody>
    {totals && <tfoot><tr>{totals.map((v,j)=><td key={j} className={v === null ? undefined : 'num'} style={sized(j)}>{v === null ? (j === 0 ? '합계' : '') : written(v, j)}</td>)}</tr></tfoot>}
  </table><p className="result-foot"><small>{(result.rows.length > rows.length || result.truncated) ? `${result.sampled ? `고르게 뽑은 ${result.rows.length.toLocaleString('ko-KR')}행${result.spreadBy ? (result.spreadBy.group ? '(그룹마다 값이 작은 순)' : '(값이 작은 순)') : ''} 중 ` : ''}처음 ${rows.length}행만 표시 · 전체 ${result.truncated ? (result.total ? result.total.toLocaleString('ko-KR') + '행' : '1,000행 이상') : result.rows.length.toLocaleString('ko-KR') + '행'}` : `${result.rows.length}행`}{sort && result.truncated ? ` · 정렬은 화면에 받은 ${result.rows.length.toLocaleString('ko-KR')}행 기준(전체 정렬은 에이전트에게 요청)` : ''}{result.columns.length > 1 ? ' · 칸 경계를 끌어 너비 조절' : ''}</small>
    <span className="result-actions">{extra}{csvHref && <a className="small-link" download href={csvHref} title="이 셀을 다시 계산해 전체 결과(최대 30만 행)를 CSV로 저장합니다">결과 CSV로 저장</a>}</span></p></div>;
}

// A cell's result with its table tools applied (pivot, calculated columns, formatting, totals).
function CellTable({run, analysisId, onUpdate}) {
  const shown = useMemo(()=>applyTableView(run.result, run.tableView), [run.result, run.tableView]);
  // Each cell's own switch, right where the table is (kept on this Mac). The tab bar's switch hides every table at once.
  const key = 'madbi-hide-table-' + run.id;
  const [hidden,setHidden] = useState(false);
  useEffect(()=>{ try { setHidden(localStorage.getItem(key) === '1'); } catch {} },[key]);
  const flip = () => setHidden(h=>{ try { h ? localStorage.removeItem(key) : localStorage.setItem(key, '1'); } catch {} return !h; });
  const count = run.result.truncated && run.result.total ? run.result.total : run.result.rows.length;
  const toggle = run.result.columns.length > 0 && <button type="button" className="link small-link cell-table-toggle" aria-expanded={!hidden} onClick={flip}>
    {hidden ? `▸ 결과 표 보기 (${count.toLocaleString('ko-KR')}행)` : '▾ 결과 표 숨기기'}</button>;
  if (hidden) return toggle;
  return <>{toggle}<Table storeKey={run.id} result={{...run.result, columns:shown.columns, rows:shown.rows}} tones={shown.tones} totals={shown.totals} display={shown.display}
      csvHref={run.steps?.length ? `/api/analyses/${analysisId}/exports/cell-${run.id}.csv` : null}
      extra={run.steps?.length && run.result.columns.length ? <SaveAsSource analysisId={analysisId} run={run}/> : null}/>
    {run.result.columns.length > 0 && <TableTools analysisId={analysisId} run={run} shown={shown} onUpdate={onUpdate}/>}</>;
}

// A cleaned / preprocessed result becomes a source of its own: the full result
// (recomputed, up to 300k rows) is uploaded like a CSV the user picked.
function SaveAsSource({analysisId, run}) {
  const [state,setState] = useState(null);
  async function save() {
    setState({busy:true});
    try {
      const r = await fetch(`/api/analyses/${analysisId}/exports/cell-${run.id}.csv?raw=1`,{cache:'no-store'});
      const cut = r.headers.get('X-MadBI-Truncated') === '1';
      if (!r.ok) throw Error('결과를 다시 계산하지 못했습니다.');
      const text = (await r.text()).replace(/^\ufeff/,'');
      const bytes = new TextEncoder().encode(text);
      const rows = Math.max(0, text.split('\r\n').length - 2), cols = run.result.columns.length;
      const large = bytes.length > 512 * 1024 || rows > 5000 || rows * cols > 20000;
      const id = crypto.randomUUID();
      const name = (run.title || '전처리 결과').replace(/[\/\\\u0000-\u001f]/g,' ').trim().slice(0,60) + '.csv';
      const up = await fetch('/api/csv-analyses',{method:'POST',body:bytes,
        headers:{'x-analysis-id':id,'x-csv-name':encodeURIComponent(name),...(large ? {'x-csv-large':'1'} : {})}});
      const body = await up.json().catch(()=>null);
      if (!up.ok) throw Error(body?.error || '새 원본을 만들지 못했습니다.');
      setState({id, name, rows, cut});
    } catch (e) { setState({error:e.message}); }
  }
  if (state?.id) return <small className="saved-source">새 원본 ‘{state.name}’({state.rows.toLocaleString('ko-KR')}행{state.cut ? ' — 30만 행에서 잘림' : ''}) 만듦 ·{' '}
    <a className="small-link" href={`/analysis/${state.id}`}>열기 →</a> <span title="다른 분석의 ‘추가 표’에서 붙여 JOIN할 수 있습니다">· 다른 분석에서 추가 표로 사용 가능</span></small>;
  return <>{state?.error && <small role="alert">{state.error}</small>}
    <button type="button" className="link small-link" disabled={state?.busy} onClick={save}
      title="이 결과(전체 행)를 새 분석의 원본으로 만듭니다. 이 분석은 그대로입니다.">{state?.busy ? '만드는 중…' : '새 원본으로 저장'}</button></>;
}

// What the second layer can do; a click puts an example request in the input.
const SPECIALIST_HINTS = [
  {label:'변화점 탐지',question:'날짜별 합계의 평균 수준이 바뀐 변화점을 찾아줘',title:'관측일의 일별 합계에서 변화 후보 한 곳 찾기'},
  {label:'요인 분석 · 회귀',question:'두 숫자 열의 관계를 단순 선형회귀로 살펴봐줘',title:'설명 변수와 결과 변수의 직선 관계'}, 
  {label:'시계열 예측 · Timestral', question:'과거 4주를 가리고 Timestral로 다시 예측해서 실제와 비교해줘', title:'주 단위 다음 4주 예측 또는 백테스트(이력 64주 이상) · 이 Mac 로컬 모델'},
  {label:'이상치 탐지', question:'주간 매출에서 이상치(급등·급락)를 찾아줘', title:'이웃 구간 중앙값·MAD로 튀는 날/주를 표시 · 로컬 통계'},
  {label:'상관 분석', question:'주별 매출·주문 수 등 숫자 열끼리 상관이 있는지 보여줘', title:'숫자 열끼리 Pearson·Spearman 상관과 p값, 열 지도 · 로컬 계산'},
  {label:'기여도 분해', question:'최근 4주 매출이 직전 4주보다 왜 변했는지 구분별 기여도로 나눠줘', title:'최근 N주와 직전 N주의 합계 변화를 구분값별로 정확히 나눠 폭포 차트로 · 로컬 계산'},
  {label:'통계 검정', question:'그룹 간 매출 차이가 통계적으로 유의한지 검정해줘', title:'2그룹 Welch t·Mann–Whitney, 3그룹 이상 분산분석·Kruskal–Wallis · 로컬 계산'},
];

// The whole notebook as one HTML file to share: every cell's question, chart,
// table, interpretation, specialist result and code — without the controls.
// The notebook as one page for export. hideCode leaves out the code (for readers who only need results).
function notebookPage(title, {hideCode = false} = {}) {
  const page = document.createElement('div');
  page.className = 'ai-analysis notebook-export-page';
  const h = document.createElement('h1'); h.textContent = title; page.appendChild(h);
  // Only the live notebook: an earlier print or export tree left in the document is not a source.
  for (const card of document.querySelectorAll('.ai-analysis:not(#madbi-print):not(.notebook-export-page) .run-card:not(.is-running)')) {
    const copy = card.cloneNode(true);
    copy.classList.remove('is-folded', 'is-revealed');   // a cell folded on screen is still exported whole
    const live = [...card.querySelectorAll('textarea')];
    [...copy.querySelectorAll('textarea')].forEach((box, i) => { const pre = document.createElement('pre'); pre.className = 'export-code'; pre.textContent = live[i]?.value ?? box.value; box.replaceWith(pre); });
    copy.querySelectorAll('details').forEach(d => d.setAttribute('open', ''));
    // Legend entries are buttons on screen (they open the colour list): keep their mark and name as plain text.
    copy.querySelectorAll('.legend-pop').forEach(n => n.remove());
    copy.querySelectorAll('.legend-button').forEach(b => { const s = document.createElement('span'); s.className = 'legend-static'; s.append(...b.childNodes); b.replaceWith(s); });
    copy.querySelectorAll('button, select, input, .run-actions, .suggestions, .chart-editor, .result-actions, .undo-bar, .manual-cell, .code-exports, .code-note, .table-tools, .revise-form, .pending-change, .code-help, .col-grip, .legend-pop, a[href^="/api/"], [role=alert]').forEach(n => n.remove());
    if (hideCode) copy.querySelectorAll('.code-steps, .export-code, .code-step').forEach(n => n.remove());
    page.appendChild(copy);
  }
  return page;
}
const notebookSnapshot = (title, options) => snapshot(notebookPage(title, options), title);
function NotebookHtml({analysisId, title, hideCode = false}) {
  const [file,setFile] = useState(null);
  const [busy,setBusy] = useState(false);
  async function prepare() {
    setBusy(true); setFile(null);
    try {
      const r = await fetch(`/api/analyses/${analysisId}/exports`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({html:notebookSnapshot(title, {hideCode})})});
      const body = await r.json(); if (r.ok) setFile(body.name);
    } finally { setBusy(false); }
  }
  const label = hideCode ? '노트북 HTML (코드 숨김)' : '노트북 HTML';
  return file ? <a className="small-link notebook-export" download={'madbi-' + file} href={`/api/analyses/${analysisId}/exports/${file}`}>{label} 준비됨 · 저장</a>
    : <button type="button" className="link small-link notebook-export" disabled={busy} onClick={prepare}
        title={hideCode ? '질문·차트·표·해석만, 코드는 빼고 한 HTML 파일로 — 보고·공유용' : '모든 셀(질문·차트·표·해석·전문 에이전트 결과·코드)을 한 HTML 파일로 — 공유·발표용'}>{busy ? '만드는 중…' : label}</button>;
}

// Clipboard API first; the classic copy command as a fallback (web views differ).
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const box = document.createElement('textarea');
    box.value = text; box.setAttribute('readonly', ''); box.style.position = 'fixed'; box.style.opacity = '0';
    document.body.appendChild(box); box.select();
    const ok = document.execCommand('copy'); box.remove(); return ok;
  } catch { return false; }
}

// The selected agent writes a report over the notebook (numbers from the cells only).
// Kinds of problems a review agent can list.
const REVIEW_LABEL = {number:'숫자 불일치', unsupported:'근거 없음', causal:'원인 단정', missing:'빠진 내용', other:'기타'};
function ReportReview({analysisId, report, agent:writer, prefs, onReport}) {
  // A different agent by default: the writer checking itself repeats its own mistakes.
  const [agent,setAgent] = useState(()=>['claude','codex','antigravity'].find(a=>a !== report.agent) ?? 'claude');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const review = report.review?.reportAt === report.createdAt ? report.review : null;
  async function run() {
    setBusy(true); setError('');
    try { const setting = prefs?.[agent] ?? {};
      onReport(await json(`/api/analyses/${analysisId}/report`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'review', agent, model:agent === 'antigravity' ? undefined : setting.model || undefined, effort:agent === 'antigravity' ? undefined : setting.effort || undefined})})); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="report-review" aria-label="보고서 검토">
    <div className="report-review-head"><b>검토 에이전트</b>
      <select value={agent} disabled={busy} aria-label="검토할 에이전트" onChange={e=>setAgent(e.target.value)}>
        {['codex','claude','antigravity'].map(a=><option key={a} value={a}>{AGENT_NAMES[a]}{a === report.agent ? ' (작성자)' : ''}</option>)}</select>
      <button type="button" className="small primary-ghost" disabled={busy} onClick={run}>{busy ? '검토 중… (20~60초)' : review ? '다시 검토' : '보고서 검토'}</button>
      <small>다른 에이전트가 보고서를 셀 결과와 한 문장씩 대조해 숫자 불일치·근거 없는 주장을 찾습니다. 보고서는 바꾸지 않습니다.</small></div>
    {error && <p role="alert">{error}</p>}
    {review && <div className="report-review-body">
      <p><AgentMark id={review.agent} size={14}/> {AGENT_NAMES[review.agent]}{review.model ? ' · ' + review.model : ''} · {new Date(review.at).toLocaleString('ko-KR')} · <b data-ok={review.issues.length === 0}>{review.issues.length ? `지적 ${review.issues.length}건` : '지적 없음'}</b>{review.verdict ? ' · ' + review.verdict : ''}</p>
      {review.issues.length > 0 && <ol>{review.issues.map((i,k)=><li key={k}><b className="review-kind" data-kind={i.kind}>{REVIEW_LABEL[i.kind]}</b>
        {i.quote && <q>{i.quote}</q>}{!i.found && i.quote && <small>(보고서에서 이 문장을 그대로 찾지 못함)</small>}
        {(i.cell || i.evidence) && <small>{i.cell ? `셀 ${String(i.cell).padStart(2,'0')}` : ''}{i.cell && i.evidence ? ' · ' : ''}{i.evidence}</small>}
        {i.fix && <small>고칠 방향 · {i.fix}</small>}</li>)}</ol>}
    </div>}
    {report.review && !review && <p><small>이전 보고서에 대한 검토가 있었습니다. 보고서를 다시 써서 새로 검토해야 합니다.</small></p>}
  </section>;
}

function Report({analysisId, agent, setting, sourceName, onOpenWiki, prefs}) {
  const [report,setReport] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [saved,setSaved] = useState(null);
  const [copied,setCopied] = useState(false);
  useEffect(()=>{ json(`/api/analyses/${analysisId}/report`).then(setReport).catch(()=>{}); },[analysisId]);
  async function write() {
    setBusy(true); setError(''); setSaved(null);
    try { setReport(await json(`/api/analyses/${analysisId}/report`,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({agent, model:setting.model, effort:setting.effort})})); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function toWiki() {
    setError('');
    const title = (report.text.match(/^#\s+(.+)$/m)?.[1] || `${sourceName || '분석'} 보고서`).slice(0, 100);
    try { setSaved(await json('/api/wiki',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({title, type:'analysis', tags:[sourceName, '보고서'].filter(Boolean), body:report.text, source:`madbi:analysis/${analysisId}#report`})})); }
    catch (e) { setError(e.message); }
  }
  return <div className="report-view">
    <div className="report-head">
      <p>쓸 에이전트: <AgentMark id={agent} size={14}/> <b>{AGENT_NAMES[agent]}</b>{setting.model ? ' · ' + setting.model : ''} (노트북 입력줄에서 고른 에이전트) · 분석 셀의 질문·결과·해석·전문 에이전트 결과만 근거로 새 세션에서 한 번 씁니다.</p>
      <button type="button" className="primary" disabled={busy} onClick={write}>{busy ? '보고서 쓰는 중… (20~60초)' : report ? '다시 쓰기' : '보고서 쓰기'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {report ? <>
      <article className="report-body"><Markdown text={report.text}/>
        {report.figures?.map(figure=><div key={figure.cell} className="report-figure">
          <h3>셀 {String(figure.cell).padStart(2,'0')} · {figure.title}</h3>
          <ResultChart result={figure.result} chart={figure.chart}/>
        </div>)}
      </article>
      <p className="report-foot"><small>{new Date(report.createdAt).toLocaleString('ko-KR')} · {AGENT_NAMES[report.agent]}{report.model ? ' · ' + report.model : ''} · 셀 {report.cells}개 기준</small>
        <span><PdfExport kind="report"/>{saved ? <>위키에 저장됨 · <button type="button" className="link" onClick={()=>onOpenWiki?.(saved.slug)}>{saved.title}</button></>
          : <button type="button" className="small" onClick={toWiki}>위키에 저장</button>}
          <button type="button" className="small" onClick={async()=>{ const ok = await copyText(report.text); setCopied(ok ? 'ok' : 'fail'); setTimeout(()=>setCopied(false), 2500); }}>
            {copied === 'ok' ? '복사됨' : copied === 'fail' ? '복사 실패 — 본문을 선택해 ⌘C' : 'Markdown 복사'}</button></span></p>
      <ReportReview analysisId={analysisId} report={report} prefs={prefs} onReport={setReport}/>
    </> : !busy && <p className="report-empty"><small>아직 보고서가 없습니다. ‘보고서 쓰기’를 누르면 셀들의 질문·결과·해석·전문 에이전트 결과를 모아 요약·주요 발견·한계·다음 단계로 정리합니다.</small></p>}
  </div>;
}

// What can be coloured in a chart: its series (value columns, or the values of the series column),
// the slices of a donut, or the one value column of a histogram, box plot and heatmap.
function colorTargets(result, chart) {
  const distinct = name => { const i = result.columns.indexOf(name); return i < 0 ? [] : [...new Set(result.rows.map(r=>r[i] == null || r[i] === '' ? '(빈 값)' : String(r[i])))]; };
  if (chart.type === 'donut') return distinct(chart.x).slice(0, 12);
  if (chart.type === 'histogram' || chart.type === 'box' || chart.type === 'heatmap') return chart.y.slice(0, 1);
  return chart.series ? distinct(chart.series).slice(0, 8) : [...chart.y, ...(chart.y2 ?? [])];
}
const contrast = (a, b) => { const lum = h => { const c = [1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x <= .03928 ? x/12.92 : ((x+.055)/1.055)**2.4); return .2126*c[0]+.7152*c[1]+.0722*c[2]; };
  const [hi, lo] = [lum(a), lum(b)].sort((x,y)=>y-x); return (hi+.05)/(lo+.05); };
// Colour pickers under ‘차트 바꾸기’. A colour is saved a moment after the picker stops moving.
function ChartColors({run, chart, busy, onChange}) {
  const names = colorTargets(run.result, chart);
  const [draft,setDraft] = useState(chart.colors ?? {});
  const [surface,setSurface] = useState('#ffffff');
  const timer = useRef(null);
  useEffect(()=>setDraft(chart.colors ?? {}),[JSON.stringify(chart.colors ?? {})]);
  // The picker of an item that has no colour of its own shows the colour it is drawn in now.
  const [defaults,setDefaults] = useState([]);
  const kind = chart.type === 'donut' ? 'slice' : 'series';
  useEffect(()=>{ const read = () => { const root = getComputedStyle(document.documentElement), hex = v => /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
      setSurface(hex(root.getPropertyValue('--surface')) ?? '#ffffff');
      setDefaults(Array.from({length:8}, (_, i) => hex(root.getPropertyValue(chart.type === 'heatmap' ? '--heat' : `--${kind}-${i+1}`)) ?? '#888888')); };
    read(); window.addEventListener('madbi:settings', read); return ()=>window.removeEventListener('madbi:settings', read); },[kind, chart.type]);
  if (!names.length) return null;
  const commit = next => { clearTimeout(timer.current); timer.current = setTimeout(()=>onChange(Object.keys(next).length ? next : null), 500); };
  const set = (name, hex) => { const next = {...draft, [name]:hex}; setDraft(next); commit(next); };
  const clear = name => { const {[name]:_, ...next} = draft; setDraft(next); commit(next); };
  const faint = names.filter(n=>draft[n] && contrast(draft[n], surface) < 2);
  return <div className="chart-colors"><b>색</b>
    {names.map((name,i)=><label key={name}><input type="color" aria-label={name + ' 색'} disabled={busy} value={draft[name] ?? defaults[i % 8] ?? '#888888'} onChange={e=>set(name, e.target.value)}/>
      {name}{draft[name] ? <button type="button" className="link small-link" disabled={busy} onClick={()=>clear(name)}>기본 색</button> : <small>기본</small>}</label>)}
    {Object.keys(draft).length > 0 && <button type="button" className="small" disabled={busy} onClick={()=>{ setDraft({}); commit({}); }}>모두 기본 색으로</button>}
    {faint.length > 0 && <span className="color-warn" role="status">{faint.join(', ')}: 배경과 비슷해 잘 안 보일 수 있어요</span>}
    <small>이 셀의 차트에만 적용 · 고르지 않은 것은 설정의 ‘차트 색’을 따름</small>
  </div>;
}

// Change a saved chart without rerunning the cell.
function ChartEditor({run, analysisId, onUpdate}) {
  const cols = run.result.columns;
  const numeric = numericChartColumns(run.result);
  const current = run.chart ?? {type:'none', x:'', y:[]};
  const distribution = isDistributionChart(current.type);
  const categoryChoices = cols.filter(c=>numeric.some(value=>value !== c));
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const singleValue = current.y[0];
  async function save(next) {
    setError('');
    setBusy(true);
    const before = run.chart ?? {type:'none', x:'', y:[]};
    const put = chart => json(`/api/analyses/${analysisId}/ai-runs/${run.id}/chart`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({chart})});
    try { onUpdate(await put(next)); pushUndo('차트 바꾸기', async()=>onUpdate(await put(before))); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function changeType(type) {
    if (type === 'none') return save({type,x:'',y:[]});
    const value = numeric.includes(singleValue) ? singleValue : numeric[0];
    if (isDistributionChart(type)) {
      const x = type === 'box' && cols.includes(current.x) && current.x !== value ? current.x : '';
      return save({type,x,y:[value]});
    }
    const x = categoryChoices.includes(current.x) ? current.x :
      categoryChoices.find(c=>!numeric.includes(c)) ?? categoryChoices.find(c=>c !== value) ?? categoryChoices[0];
    if (isSingleValueChart(type)) {
      const y = [current.y.find(c=>c !== x && numeric.includes(c)) ?? numeric.find(c=>c !== x)];
      // A heatmap crosses two item columns; donut and waterfall have none.
      const series = type === 'heatmap' ? (current.series && current.series !== x && !y.includes(current.series) ? current.series
        : cols.find(c=>c !== x && !y.includes(c) && !numeric.includes(c))) : undefined;
      return save({type, x, y, series});
    }
    save(withAxes(type,x));
  }
  function withAxes(type,x) {
    let y = current.y.filter(c=>c !== x && numeric.includes(c));
    if (!y.length) y = numeric.filter(c=>c !== x).slice(0,1);
    const series = current.series && current.series !== x && !y.includes(current.series) ? current.series : undefined;
    return {...current, type, x, y:series ? y.slice(0,1) : y, series};
  }
  const on = current.type !== 'none';
  const single = Boolean(current.series) || isSingleValueChart(current.type);
  const seriesChoices = cols.filter(c=>c !== current.x && !current.y.includes(c) && (isExtendedChart(current.type) || !numeric.includes(c)));
  return <details className="chart-editor"><summary>차트 바꾸기{run.chartEditedAt ? ' · 직접 바꿈' : ''}</summary>
    <div className="chart-editor-row">
      <label>종류 <select disabled={busy} value={current.type} onChange={e=>changeType(e.target.value)}>{CHART_TYPES.map(([v,l])=>
        <option key={v} value={v} disabled={v !== 'none' && (isDistributionChart(v) ? !numeric.length : !categoryChoices.length ||
          (v === 'heatmap' && cols.filter(c=>!numeric.includes(c)).length < 2))}>{l}</option>)}</select></label>
      {current.type === 'box' && <label>그룹 열 <select aria-label="그룹 열" disabled={busy} value={current.x ?? ''} onChange={e=>save({...current,x:e.target.value})}>
        <option value="">전체</option>{cols.filter(c=>c !== singleValue).map(c=><option key={c}>{c}</option>)}</select></label>}
      {distribution && <label>값 열 <select aria-label="값 열" disabled={busy} value={singleValue} onChange={e=>save({...current,y:[e.target.value],x:current.x === e.target.value ? '' : current.x})}>
        {numeric.map(c=><option key={c}>{c}</option>)}</select></label>}
      {current.type === 'histogram' && <label>구간 수 <select aria-label="구간 수" disabled={busy} value={current.bins ?? ''} onChange={e=>save({...current,bins:e.target.value ? Number(e.target.value) : undefined})}>
        <option value="">자동</option>{Array.from({length:MAX_BINS-MIN_BINS+1},(_,i)=>i+MIN_BINS).map(n=><option key={n} value={n}>{n}</option>)}</select></label>}
      {on && !distribution && <>
        <label>{isExtendedChart(current.type) ? '항목 열' : '가로축'} <select aria-label={isExtendedChart(current.type) ? '항목 열' : '가로축'} disabled={busy} value={current.x} onChange={e=>save(withAxes(current.type,e.target.value))}>
          {categoryChoices.map(c=><option key={c}>{c}</option>)}</select></label>
        <span className="chart-editor-y">값 {numeric.filter(c=>c !== current.x && c !== current.series).map(c=><label key={c}><input type="checkbox"
          disabled={busy || (current.y.length === 1 && current.y.includes(c)) || (!single && current.y.length >= 6 && !current.y.includes(c))} checked={current.y.includes(c)}
          onChange={e=>{ const y = e.target.checked ? (single ? [c] : [...current.y,c]) : current.y.filter(v=>v !== c);
            save({...current,y,y2:(current.y2 ?? []).filter(v=>!y.includes(v))}); }}/> {c}</label>)}</span>
        {seriesChoices.length>0 && current.type !== 'donut' && current.type !== 'waterfall' && <label>{current.type === 'heatmap' ? '세로 열' : '구분(계열)'} <select disabled={busy} value={current.series ?? ''} onChange={e=>save({...current,series:e.target.value || undefined,y:e.target.value ? current.y.slice(0,1) : current.y})}>
          {current.type !== 'heatmap' && <option value="">없음</option>}{seriesChoices.map(c=><option key={c}>{c}</option>)}</select></label>}
      </>}
      {['bar','line','scatter'].includes(current.type) && <label>세로축 <select aria-label="세로축 시작" disabled={busy} value={current.zero === true ? 'zero' : current.zero === false ? 'close' : ''}
        onChange={e=>{ const {zero:_, ...rest} = current; save(e.target.value ? {...rest, zero:e.target.value === 'zero'} : rest); }}>
        <option value="">자동</option><option value="zero">0부터</option><option value="close">차이 확대</option></select></label>}
    </div>
    {on && current.type !== 'waterfall' && <ChartColors run={run} chart={current} busy={busy} onChange={colors=>{ const {colors:_, ...rest} = current; save(colors ? {...rest, colors} : rest); }}/>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

// Example requests built from this table's columns (starter card and Tab completion).
function useExamples(analysisId) {
  const [examples,setExamples] = useState([]);
  useEffect(()=>{ json(`/api/analyses/${analysisId}/schema`).then(schema=>{
    const cols = schema?.columns ?? [];
    const date = cols.find(c=>/^(DATE|TIMESTAMP)/.test(c.type))?.name;
    // ID-like columns (order_id, 고객번호 …) make useless groups; prefer a text column with few distinct values.
    const idLike = name => /(^|[_\s-])(id|no|key|code)$|^id$|번호$|코드$|아이디$/i.test(name);
    // Years, seasons and 0/1 marks are numbers in the file but not amounts: ‘시즌 합계’ means nothing.
    const numeric = cols.filter(c=>/^(BIGINT|DOUBLE|INTEGER|DECIMAL|HUGEINT|FLOAT|SMALLINT)/.test(c.type) && !idLike(c.name));
    const timeLike = name => /(^|[_\s-])(year|season|month|quarter|week|day|yr)$|연도$|년도$|시즌$|^년$|^월$|분기$|주차$/i.test(name);
    const markLike = name => /^(is|has|flag)[_\s-]|_or_|[_\s-](yn|flag)$|여부$/i.test(name);
    const step = numeric.find(c=>timeLike(c.name))?.name;
    const nums = numeric.filter(c=>!timeLike(c.name) && !markLike(c.name)).map(c=>c.name);
    const how = name => /sales|revenue|amount|qty|quantity|cost|profit|orders|매출|금액|수량|비용|이익|건수|판매|주문/i.test(name) ? '합계' : '평균';
    const cat = (cols.find(c=>c.type === 'VARCHAR' && c.values?.length >= 2) ?? cols.find(c=>c.type === 'VARCHAR' && !idLike(c.name)))?.name;
    const num = nums[0];
    setExamples([
      date && num ? `월별 ${num} ${how(num)} 추이를 선 차트로` : step && num && `${step}별 ${num} ${how(num)} 추이를 선 차트로`,
      cat && num && `${cat}별 ${num} ${how(num) === '합계' ? '합계를' : '평균을'} 큰 순서로 막대로`,
      cat && nums[1] && `${cat}별 ${num}와 ${nums[1]}를 함께 비교해줘`,
      num && `${num} 분포를 구간별 막대로 보여주고 튀는 값을 알려줘`,
    ].filter(Boolean));
  }).catch(()=>{}); },[analysisId]);
  return examples;
}
// Empty notebook: auto explore, or example requests.
function StarterCard({examples, onPick, onExplore}) {
  return <div className="starter-card">
    <p><b>무엇부터 볼까요?</b> 오른쪽 대화 칸에 말로 물어보세요. 막막하면 아래 예시를 누르거나 ‘자동 탐색’에 맡기세요.</p>
    <div className="starter-actions">
      <button type="button" className="primary small" onClick={onExplore} title="에이전트가 질문 몇 개를 골라 셀로 실행합니다(개수는 설정에서 변경, 약 1~2분)"><Icon name="compass"/> 자동 탐색</button>
      {examples.slice(0, 3).map(e=><button type="button" key={e} className="chip" onClick={()=>onPick(e)}>{e}</button>)}
    </div>
  </div>;
}

// Agent answers may use **bold**; nothing else is interpreted.
function Answer({text}) { return <Markdown text={text}/>; }

// Values the user changes on screen; cells use them as {{name}} (SQL) or
// params["name"] (Python). ‘다시 계산’ re-runs every cell without the agent.
function Params({analysisId, onRecomputed}) {
  const [list,setList] = useState([]);
  const [saved,setSaved] = useState('[]');
  const [adding,setAdding] = useState(false);
  // A new parameter starts as a choice list picked from the CSV: the columns are listed right away.
  const blankDraft = {name:'', type:'select', value:'', label:'', options:'', min:'', max:'', step:'1'};
  const [columnQuery,setColumnQuery] = useState('');
  const [draft,setDraft] = useState(blankDraft);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  // A choice list is built from a CSV column: the columns are listed, a click shows that column's values.
  const [valueColumns,setValueColumns] = useState([]);
  const [picker,setPicker] = useState(null);       // {column, values:[{value,count}], more, query, numeric, min, max, ask}
  const autoName = useRef(true);                    // the name box still holds our suggestion (or nothing)
  useEffect(()=>{ if (adding && draft.type === 'select' && !valueColumns.length)
    json(`/api/analyses/${analysisId}/filters`).then(d=>setValueColumns(d.columns ?? [])).catch(()=>{}); },[adding, draft.type]);
  const setPick = picked => setDraft(d=>({...d, picked, options:picked.join(', '), value:picked.includes(d.value) ? d.value : ''}));
  const togglePick = value => setPick((draft.picked ?? []).includes(value) ? draft.picked.filter(v=>v !== value) : [...(draft.picked ?? []), value]);
  // ‘추가’ button or Enter in any box of the form.
  async function addParam() {
    if (!draft.name) return setMessage('이름을 영문으로 적어 주세요.');
    const made = paramFromDraft(draft);
    if (made.error) return setMessage(made.error);
    if (list.some(p=>p.name === made.param.name)) return setMessage('같은 이름의 파라미터가 이미 있습니다.');
    if (await store([...list, made.param])) { closeForm(); setMessage(`${made.param.name} 파라미터를 추가했습니다. 코드에서 {{${made.param.name}}}로 씁니다.`); }
  }
  function closeForm() { setAdding(false); setPicker(null); setDraft(blankDraft); setColumnQuery(''); autoName.current = true; }
  async function openPicker(column) {
    setMessage('');
    try {
      const d = await json(`/api/analyses/${analysisId}/filters?column=${encodeURIComponent(column)}`);
      const values = d.values.filter(v=>v.value !== null && v.value !== '');
      // A number column with many values is usually better as a slider: ask instead of deciding.
      const ask = d.numeric && values.length > 12 && Number.isFinite(d.min) && Number.isFinite(d.max) && d.min < d.max;
      setPicker({column, values, more:d.more, query:'', numeric:d.numeric, min:d.min, max:d.max, ask});
      const suggested = column.replace(/[^A-Za-z0-9_]/g,''), free = suggested && !list.some(p=>p.name === suggested);
      const picked = ask || values.length > 12 ? [] : values.map(v=>v.value);
      setDraft(d0=>({...d0, picked, options:picked.join(', '), value:'', manual:false,
        name:autoName.current || !d0.name ? (free ? suggested : '') : d0.name}));
    } catch (failure) { setMessage(failure.message); }
  }
  function useSlider() {
    const span = picker.max - picker.min, power = 10 ** Math.floor(Math.log10(span / 20)), ratio = span / 20 / power;
    const whole = Number.isInteger(picker.min) && Number.isInteger(picker.max);
    const step = Math.max(whole ? 1 : 0, (ratio < 1.5 ? 1 : ratio < 3.5 ? 2 : ratio < 7.5 ? 5 : 10) * power);
    // Round the range outward to whole steps so both ends can be reached.
    const clean = v => Number(v.toPrecision(12)), low = clean(Math.floor(picker.min / step) * step), high = clean(Math.ceil(picker.max / step) * step);
    setDraft(d=>({...d, type:'slider', min:String(low), max:String(high), step:String(clean(step)), value:String(low), picked:undefined, options:''}));
    setPicker(null);
  }
  useEffect(()=>{ json(`/api/analyses/${analysisId}/params`).then(p=>{ setList(p); setSaved(JSON.stringify(p)); }).catch(()=>{}); },[analysisId]);
  async function store(next) {
    try { const p = await json(`/api/analyses/${analysisId}/params`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
      setList(p); setSaved(JSON.stringify(p)); setMessage(''); return true; }
    catch (failure) { setMessage(failure.message); return false; }
  }
  async function recompute(next = list) {
    if (JSON.stringify(next) !== saved && !(await store(next))) return;
    setBusy(true); setMessage('');
    try { const r = await json(`/api/analyses/${analysisId}/ai-runs/recompute`,{method:'POST'});
      onRecomputed(r.runs); const changed = r.summary.filter(x=>x.changed).length, failed = r.summary.filter(x=>!x.ok).length;
      setMessage(`${r.summary.length}개 셀 다시 계산 · 바뀐 결과 ${changed}개${failed ? ` · 실패 ${failed}개` : ''}`); }
    catch (failure) { setMessage(failure.message); }
    finally { setBusy(false); }
  }
  const dirty = JSON.stringify(list) !== saved;
  return <div className="params-bar">
    <b>파라미터</b>
    {list.map((p,i)=><label key={p.name} className="param" title={p.label || p.name}>
      <code>{p.name}</code>
      <ParamControl p={p} disabled={busy} onChange={value=>setList(list.map((x,j)=>j === i ? {...x, value} : x))}
        onCommit={p.control || p.type !== 'date' ? value=>recompute(list.map((x,j)=>j === i ? {...x, value} : x)) : undefined}/>
      <button type="button" className="link" aria-label={p.name + ' 삭제'} onClick={()=>store(list.filter((_,j)=>j !== i))}><Icon name="x" size={14}/></button>
    </label>)}
    {!adding && <button type="button" className="small" onClick={()=>setAdding(true)}>+ 파라미터</button>}
    {adding && <span className="param-new" onKeyDown={e=>{ if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && e.target.tagName === 'INPUT' && e.target.type !== 'search') { e.preventDefault(); addParam(); } }}>
      <input placeholder="이름(영문)" aria-label="파라미터 이름" value={draft.name} size={10}
        onChange={e=>{ autoName.current = false; setDraft({...draft, name:e.target.value.replace(/[^A-Za-z0-9_]/g,'')}); }}/>
      <select value={draft.type} aria-label="파라미터 종류" onChange={e=>{ setPicker(null); setDraft({...draft, type:e.target.value, picked:undefined, options:'', value:'', manual:false}); }}>
        <option value="select">선택 목록 (CSV 값에서)</option><option value="slider">슬라이더</option>
        <option value="number">숫자</option><option value="text">글자</option><option value="date">날짜</option></select>
      {draft.type === 'select' && draft.manual && <input placeholder="값 목록(쉼표로 구분)" aria-label="선택 목록 값" value={draft.options} size={26} onChange={e=>setDraft({...draft, options:e.target.value, picked:undefined})}/>}
      {draft.type === 'select' && !draft.manual && (draft.picked?.length ?? 0) > 0 && <label className="param-first">처음 값 <select aria-label="처음 값" value={draft.value || draft.picked[0]}
        onChange={e=>setDraft({...draft, value:e.target.value})}>{draft.picked.map(v=><option key={v}>{v}</option>)}</select></label>}
      {draft.type === 'slider' && <><input placeholder="최소" aria-label="슬라이더 최소" value={draft.min} size={6} inputMode="decimal" onChange={e=>setDraft({...draft, min:e.target.value})}/>
        <input placeholder="최대" aria-label="슬라이더 최대" value={draft.max} size={6} inputMode="decimal" onChange={e=>setDraft({...draft, max:e.target.value})}/>
        <input placeholder="간격" aria-label="슬라이더 간격" value={draft.step} size={5} inputMode="decimal" onChange={e=>setDraft({...draft, step:e.target.value})}/></>}
      {draft.type !== 'select' && <input placeholder={draft.type === 'slider' ? '처음 값(선택)' : '값'} aria-label="파라미터 값" value={draft.value} size={8} type={draft.type === 'date' ? 'date' : 'text'} onChange={e=>setDraft({...draft, value:e.target.value})}/>}
      <input placeholder="설명(선택)" aria-label="파라미터 설명" value={draft.label} size={10} onChange={e=>setDraft({...draft, label:e.target.value})}/>
      <button type="button" className="small primary-ghost" disabled={!draft.name} onClick={addParam}>추가</button>
      <button type="button" className="small" onClick={closeForm}>취소</button>
      {!draft.name && <small className="param-hint">이름을 영문으로 적어 주세요. 코드에서 {'{{이름}}'}으로 씁니다.</small>}</span>}
    {adding && draft.type === 'select' && !picker && !draft.manual && (()=>{
      const q = columnQuery.trim().toLowerCase(), visible = valueColumns.filter(c=>!q || c.toLowerCase().includes(q));
      return <div className="value-picker" role="group" aria-label="값을 가져올 열 고르기">
        <div className="value-picker-head"><b>1. CSV의 어느 열에서 값을 가져올까요?</b>
          {valueColumns.length > 8 && <input type="search" placeholder="열 이름 검색" aria-label="열 이름 검색" value={columnQuery} onChange={e=>setColumnQuery(e.target.value)}/>}
          <button type="button" className="link" onClick={()=>setDraft({...draft, manual:true})}>값을 직접 적기</button></div>
        <div className="value-picker-list">{valueColumns.length === 0 ? <small>열 목록을 읽는 중…</small> : visible.length === 0 ? <small>검색 결과가 없습니다.</small> : visible.map(c=>
          <button type="button" key={c} className="value-pick" onClick={()=>openPicker(c)}>{c}</button>)}</div>
      </div>; })()}
    {adding && draft.type === 'select' && draft.manual && <div className="value-picker"><div className="value-picker-head">
      <button type="button" className="small" onClick={()=>setDraft({...draft, manual:false, options:'', picked:undefined})}>← CSV 열에서 고르기</button>
      <small>위 칸에 선택지로 쓸 값을 쉼표로 나눠 적어 주세요. 예: 서울, 부산, 대구</small></div></div>}
    {adding && draft.type === 'select' && picker?.ask && <div className="value-picker" role="group" aria-label={picker.column + ' 만들 방법'}>
      <div className="value-picker-head"><button type="button" className="small" onClick={()=>{ setPicker(null); setPick([]); }}>← 다른 열</button>
        <b>{picker.column}</b><small>숫자 열입니다 · {picker.min.toLocaleString('ko-KR')} ~ {picker.max.toLocaleString('ko-KR')} · 서로 다른 값 {picker.more ? '200개 이상' : picker.values.length + '개'}</small></div>
      <div className="value-picker-list"><button type="button" className="small primary-ghost" onClick={useSlider}>슬라이더로 만들기 (범위에서 고름)</button>
        <button type="button" className="small" onClick={()=>setPicker({...picker, ask:false})}>값 목록에서 고르기</button></div>
    </div>}
    {adding && draft.type === 'select' && picker && !picker.ask && (()=>{
      const q = picker.query.trim().toLowerCase(), picked = draft.picked ?? [];
      const visible = picker.values.filter(v=>!q || v.value.toLowerCase().includes(q));
      return <div className="value-picker" role="group" aria-label={picker.column + ' 값 고르기'}>
        <div className="value-picker-head"><button type="button" className="small" onClick={()=>{ setPicker(null); setPick([]); }}>← 다른 열</button>
          <b>2. {picker.column} 열에서 선택지로 쓸 값</b>
          <input type="search" placeholder="값 검색" aria-label="값 검색" value={picker.query} onChange={e=>setPicker({...picker, query:e.target.value})}/>
          <button type="button" className="small" onClick={()=>setPick([...new Set([...picked, ...visible.map(v=>v.value)])])}>{q ? '검색된 값 모두 선택' : '모두 선택'}</button>
          <button type="button" className="small" onClick={()=>setPick(q ? picked.filter(p=>!visible.some(v=>v.value === p)) : [])}>{q ? '검색된 값 해제' : '모두 해제'}</button></div>
        <small className="value-picker-status" role="status">{picked.length === 0 ? '선택지로 쓸 값을 눌러 고르세요.'
          : `${picked.length}개 선택됨(✓ 표시) · 전체 ${picker.values.length}개${picker.more ? ' (행 수 많은 순 200개까지 표시)' : ''}. 누르면 빠지고, 다시 누르면 들어갑니다.`}{q ? ` 검색 결과 ${visible.length}개.` : ''}</small>
        <div className="value-picker-list">{visible.length === 0 ? <small>검색 결과가 없습니다.</small> : visible.map(v=>
          <button type="button" key={v.value} className="value-pick" aria-pressed={picked.includes(v.value)} onClick={()=>togglePick(v.value)}>
            {v.value} <small>{v.count.toLocaleString('ko-KR')}행</small></button>)}</div>
        {picked.length > 60 && <small role="alert">선택 목록에는 60개까지 넣을 수 있습니다. 지금 {picked.length}개입니다.</small>}
      </div>; })()}
    <button type="button" className="small primary-ghost" disabled={busy} onClick={()=>recompute()}
      title="모든 셀을 지금 파라미터로 다시 실행합니다(에이전트 호출 없음)">{busy ? '다시 계산 중…' : dirty ? '저장하고 다시 계산' : '모두 다시 계산'}</button>
    {message && <small>{message}</small>}
  </div>;
}

// What the upload check found in the source: shown once above the notebook, can be folded away.
function DataHealth({analysisId}) {
  const [health,setHealth] = useState(null);
  const [closed,setClosed] = useState(false);
  useEffect(()=>{ json(`/api/analyses/${analysisId}/health`).then(setHealth).catch(()=>{});
    try { setClosed(localStorage.getItem('madbi-health-closed-' + analysisId) === '1'); } catch {} },[analysisId]);
  const warns = (health?.issues ?? []).filter(i=>i.level === 'warn'), notes = (health?.issues ?? []).filter(i=>i.level !== 'warn');
  if (!warns.length && !notes.length) return null;
  const toggle = () => { const next = !closed; setClosed(next); try { next ? localStorage.setItem('madbi-health-closed-' + analysisId, '1') : localStorage.removeItem('madbi-health-closed-' + analysisId); } catch {} };
  return <div className={'data-health' + (warns.length ? ' has-warn' : '')} role="status">
    <p><b>데이터 점검</b> {warns.length ? `확인이 필요한 점 ${warns.length}건` : `참고 ${notes.length}건`}
      <small> · 원본 {health.total.toLocaleString('ko-KR')}행을 이 Mac에서 점검 · 원본은 바꾸지 않음</small>
      <button type="button" className="link" onClick={toggle}>{closed ? '자세히' : '접기'}</button></p>
    {!closed && <ul>{[...warns, ...notes].map((i,k)=><li key={k} className={i.level === 'warn' ? 'is-warn' : ''}>{i.text}</li>)}</ul>}
    {!closed && warns.length > 0 && <p><small>분석 요청에 이 점검 결과가 함께 전달됩니다. 행을 제외하려면 열의 의미를 확인한 뒤 제외할 열과 값을 요청에 적어 주세요.</small></p>}
  </div>;
}

// Other analyses' CSVs attached by name, so SQL can JOIN them (t_name).
export function useAttachedTables(analysisId) {
  const [list,setList] = useState([]);
  const [recent,setRecent] = useState([]);
  const [error,setError] = useState('');
  const queue = useRef(Promise.resolve());
  const url = `/api/analyses/${analysisId}/tables`;
  function enqueue(task) {
    const result = queue.current.then(task);
    queue.current = result.catch(()=>{});
    return result;
  }
  async function loadRecent() {
    try { const items = await json('/api/analyses/recent'); setRecent(items.filter(item=>item.id !== analysisId)); }
    catch { /* Keep the last available source names. */ }
  }
  useEffect(()=>{
    if (!analysisId) return;
    const read = ()=>enqueue(async()=>{
      try { setList(await json(url)); setError(''); }
      catch { setError('추가 표 목록을 불러오지 못했습니다.'); }
    });
    const refresh = ()=>{ read(); loadRecent(); };
    refresh();
    window.addEventListener('focus',refresh);
    window.addEventListener('madbi:analyses-changed',loadRecent);
    return ()=>{
      window.removeEventListener('focus',refresh);
      window.removeEventListener('madbi:analyses-changed',loadRecent);
    };
  },[analysisId]);
  function change(action, table) {
    return enqueue(async()=>{
      try {
        setList(await json(url, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...table})}));
        setError('');
        window.dispatchEvent(new Event('madbi:tables'));
        return true;
      } catch (failure) {
        if (action === 'detach') setError(`추가 표 ‘${table.alias}’ 제거에 실패했습니다. 다시 시도해 주세요.`);
        else setError(failure.message || '추가 표를 붙이지 못했습니다.');
        return false;
      }
    });
  }
  const nameOf = id => recent.find(r=>r.id === id)?.name ?? id.slice(0,8);
  return {list,recent,error,change,loadRecent,nameOf};
}

function Tables({tables}) {
  const {list,recent,change,loadRecent,nameOf} = tables;
  const [adding,setAdding] = useState(false);
  const [pick,setPick] = useState('');
  const [alias,setAlias] = useState('');
  const [message,setMessage] = useState('');
  const [uploading,setUploading] = useState('');
  const [dragging,setDragging] = useState(false);
  const fileInput = useRef(null);
  const latest = useRef(list);
  latest.current = list;
  // Add data: a CSV file (picked or dropped on this screen) becomes its own source and is attached here as t_name.
  async function addFile(picked) {
    if (!picked || uploading) return;
    if (!/\.(csv|xlsx)$/i.test(picked.name)) { setMessage('CSV 또는 엑셀(.xlsx) 파일을 넣어 주세요.'); return; }
    if (latest.current.length >= 8) { setMessage('추가 표는 8개까지 붙일 수 있습니다.'); return; }
    setMessage(''); setUploading(picked.name);
    try {
      // Adding an Excel workbook uses its first visible sheet, in workbook order.
      let sheetNote = '';
      if (/\.xlsx$/i.test(picked.name)) { const book = await openWorkbook(picked);
        sheetNote = ` 표시 시트 ‘${book.sheets[0]}’의 표를 썼습니다.${book.sheets.length > 1 ? ' 다른 시트는 시작 화면에서 고를 수 있습니다.' : ''}`;
        picked = await sheetToCsvFile(book, book.sheets[0], picked.name); }
      const file = await toUtf8Csv(picked);
      if (file.size > maxLargeBytes) throw Error('200MB 이하의 CSV를 넣어 주세요.');
      const id = crypto.randomUUID();
      const up = await fetch('/api/csv-analyses',{method:'POST', body:file,
        headers:{'x-analysis-id':id, 'x-csv-name':encodeURIComponent(file.name), ...(file.size > maxBytes ? {'x-csv-large':'1'} : {})}});
      const body = await up.json().catch(()=>null);
      if (!up.ok) throw Error(body?.error || '파일을 올리지 못했습니다.');
      const taken = new Set(latest.current.map(t=>t.alias));
      const base = 't_' + ((file.name.replace(/\.csv$/i,'').toLowerCase().match(/[a-z0-9]+/g) ?? []).join('_').slice(0, 20) || 'table');
      let alias = base, n = 2;
      while (taken.has(alias) || alias === 't_table') alias = (base + '_' + n++).slice(0, 32);
      await loadRecent();
      if (await change('attach', {alias, analysisId:id})) setMessage(`‘${file.name}’ 파일을 ${alias} 이름으로 붙였습니다. SQL에서 ${alias}로 JOIN하거나, 말로 “${alias}와 합쳐서…”라고 요청하세요.${sheetNote}${file.skippedLines ? ' ' + skippedNote(file).trim() : ''}`);
    } catch (failure) { setMessage(failure.message || '파일을 추가하지 못했습니다.'); }
    finally { setUploading(''); if (fileInput.current) fileInput.current.value = ''; }
  }
  useEffect(()=>{
    const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const over = e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); };
    const leave = e => { if (e.relatedTarget === null) setDragging(false); };
    const drop = e => { if (!hasFiles(e)) return; e.preventDefault(); setDragging(false); addFile(e.dataTransfer.files?.[0]); };
    const open = () => fileInput.current?.click();
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    window.addEventListener('madbi:add-data', open);
    return ()=>{ window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop);
      window.removeEventListener('madbi:add-data', open); };
  });
  const suggest = id => { const base = (nameOf(id).replace(/\.csv$/i,'').toLowerCase().match(/[a-z0-9]+/g) ?? []).join('_').slice(0, 20);
    return 't_' + (base || 'table' + (list.length + 1)); };
  return <div className="params-bar tables-bar">
    {dragging && <div className="drop-overlay" aria-hidden="true"><div>CSV 파일을 놓으면 이 분석에 추가 표로 붙입니다</div></div>}
    <b>추가 표</b>
    {list.length === 0 && !adding && <small>CSV 파일을 이 화면에 끌어다 놓거나 ‘데이터 추가’로 붙이면 SQL·자연어 분석에서 함께 쓸 수 있습니다(JOIN).</small>}
    {list.map(t=><span key={t.alias} className="param" title={nameOf(t.analysisId)}><code>{t.alias}</code><small>{nameOf(t.analysisId)}</small>
      <button type="button" className="link" aria-label={t.alias + ' 빼기'} onClick={()=>change('detach',{alias:t.alias})}><Icon name="x" size={14}/></button></span>)}
    <input ref={fileInput} type="file" className="visually-hidden" tabIndex={-1} aria-hidden="true" accept=".csv,text/csv,.xlsx" onChange={e=>addFile(e.target.files?.[0])}/>
    <button type="button" className="small primary-ghost" disabled={Boolean(uploading)} onClick={()=>fileInput.current?.click()}
      title="CSV 파일을 골라 이 분석에 추가 표로 붙입니다(엑셀 한글 CP949 자동 변환). 이 화면에 끌어다 놓아도 됩니다.">{uploading ? `‘${uploading.slice(0, 20)}’ 올리는 중…` : '+ 데이터 추가(파일)'}</button>
    {!adding ? (recent.some(r=>!r.deleted) && <button type="button" className="small" onClick={()=>setAdding(true)} title="이미 올린 다른 분석의 원본을 붙입니다">+ 기존 원본에서</button>) : <span className="param-new">
      <select value={pick} onChange={e=>{ setPick(e.target.value); setAlias(suggest(e.target.value)); }}>
        <option value="">분석 선택</option>{recent.filter(r=>!r.deleted).map(r=><option key={r.id} value={r.id}>{r.name} ({r.rows.toLocaleString('ko-KR')}행)</option>)}</select>
      <input value={alias} size={12} placeholder="t_이름" onChange={e=>setAlias(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,''))}/>
      <button type="button" className="small" disabled={!recent.some(r=>r.id === pick && !r.deleted) || !/^t_[a-z0-9_]{1,30}$/.test(alias)}
        onClick={async()=>{ if (await change('attach',{alias, analysisId:pick})) { setAdding(false); setPick(''); setAlias(''); } }}>추가</button>
      <button type="button" className="small" onClick={()=>setAdding(false)}>취소</button></span>}
    {message && <small role="status">{message}</small>}
  </div>;
}

function Stat({label, value, note, strong}) {
  return <div className={'stat' + (strong ? ' is-strong' : '')}><small>{label}</small><b className={String(value).length > 12 ? 'is-long' : undefined}>{value}</b>{note && <small>{note}</small>}</div>;
}

// A custom specialist's result (see lib/specialists.server.mjs): number cards, charts, validation,
// assumptions and the first-layer agent's reading of it. The cell's table below is its first table.
// Where a specialist cell's input cell is now: gone, moved (current number), or computed again after this run.
function originOf(run, runs) {
  const from = run.specialistResult?.from; if (!from) return null;
  const at = runs.findIndex(r=>r.id === from.id); if (at < 0) return 'gone';
  return {number: at + 1, changed: (runs[at].recomputedAt ?? 0) > run.createdAt};
}
// Colours picked from a chart's legend: saved for that chart only, and ⌘Z puts the previous colours back.
// index = which chart of a specialist result (null: the cell's own chart).
function useRecolor(analysisId, run, onUpdate, index = null) {
  const timer = useRef(null), latest = useRef(run); latest.current = run;
  return (name, hex, live = false) => {
    const put = body => json(`/api/analyses/${analysisId}/ai-runs/${run.id}/chart`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const apply = async () => {
      const now = latest.current, chart = index === null ? now.chart : now.specialistResult?.charts?.[index]?.chart; if (!chart) return;
      const before = chart.colors ?? null, colors = {...(before ?? {})}; if (hex) colors[name] = hex; else delete colors[name];
      const {colors:_, ...rest} = chart;
      const body = c => index === null ? {chart: c ? {...rest, colors:c} : rest} : {specialistChart:index, colors:c};
      try { onUpdate(await put(body(Object.keys(colors).length ? colors : null)));
        pushUndo(`‘${name}’ 색 바꾸기`, async()=>onUpdate(await put(body(before)))); }
      catch (e) { toast(e.message || '색을 저장하지 못했습니다'); } };
    clearTimeout(timer.current);
    if (live) timer.current = setTimeout(apply, 500); else apply();
  };
}
function SpecialistFigure({run, index, figure, analysisId, onUpdate}) {
  const recolor = useRecolor(analysisId, run, onUpdate, index);
  return <figure className="custom-chart" data-chart-box><figcaption>{figure.title}</figcaption><ResultChart result={{columns:figure.columns, rows:figure.rows}} chart={figure.chart} onColor={analysisId && onUpdate ? recolor : null}/><SaveChart title={[run.title, figure.title].filter(Boolean).join(' · ')} className="link small-link"/></figure>;
}
// How far a checked result may be trusted, in one everyday phrase.
const TRUST = v => v?.passed === true ? ['yes', '참고할 만해요'] : v?.passed === false ? ['no', '아직 믿기 어려워요'] : ['unknown', '큰 흐름만 참고하세요'];
function CustomSpecialist({run, origin, analysisId, onUpdate, children = null}) {
  const r = run.specialistResult, simple = r.simple;
  const [code,setCode] = useState(null);
  const [explaining,setExplaining] = useState(false), [explainError,setExplainError] = useState('');
  const explain = async () => { setExplaining(true); setExplainError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist-explain`, {method:'POST'})); }
    catch (e) { setExplainError(e.message || '설명을 쓰지 못했습니다.'); } finally { setExplaining(false); } };
  const check = r.validation
    ? <p className="custom-validation" data-ok={r.validation.passed === true ? 'yes' : r.validation.passed === false ? 'no' : 'unknown'}>
      {/* A specialist with several checks words its own heading (“검증 3개 중 2개 통과”); otherwise pass / below the bar. */}
      <b>{r.validation.label.startsWith('검증 ') ? r.validation.label : r.validation.passed === true ? '검증 통과' : r.validation.passed === false ? '검증 미달' : '검증'}</b> {r.validation.label.startsWith('검증 ') ? '' : r.validation.label + ': '}{r.validation.value}{r.validation.baseline && <small className="custom-validation-detail">{r.validation.baseline}</small>}</p>
    : <p className="custom-validation" data-ok="unknown"><b>검증 없음</b> 이 전문 에이전트는 검증 결과를 내지 않았습니다.</p>;
  const source = <p className="custom-inputs"><small>{r.from ? <>실행에 사용한 자료 · {origin === 'gone' ? <span>셀 {String(r.from.number).padStart(2,'0')} · {r.from.title}(지금은 지워진 셀)</span> : <button type="button" className="link" onClick={()=>window.dispatchEvent(new CustomEvent('madbi:reveal-cell',{detail:{id:r.from.id}}))}>셀 {String(origin?.number ?? r.from.number).padStart(2,'0')} · {r.from.title}</button>}의 결과 {r.from.rows.toLocaleString('ko-KR')}행{origin?.changed ? ' · 그 셀은 이 실행 뒤에 다시 계산됨(아래 결과는 이전 값 기준)' : ''}</> : '실행에 사용한 자료 · 원본 전체'}</small></p>;
  const inputs = Object.keys(r.inputs).length > 0 && <details className="custom-notes custom-input-list"><summary>입력 {Object.keys(r.inputs).length}개 보기</summary>
      <p><small>{Object.entries(r.inputs).map(([k,v])=>`${k}=${Array.isArray(v) ? (v.length ? v.join(',') : '전부') : v}`).join(' · ')}</small></p></details>;
  const figures = (from, to) => r.charts.slice(from, to).map((c,i)=><SpecialistFigure key={from + i} run={run} index={from + i} figure={c} analysisId={analysisId} onUpdate={onUpdate}/>);
  const cards = list => list.length > 0 && <div className="stats">{list.map((s,i)=><Stat key={i} strong={i === 0} label={s.label} value={s.value} note={s.note}/>)}</div>;
  // An explanation written for numbers that were recomputed since stays, marked; one click writes it for the numbers shown now.
  const answer = <>{run.specialistAnswer && <div className={'run-answer' + (run.specialistAnswerStale ? ' is-stale' : '')}>
      {run.specialistAnswerStale && <small>다시 계산해서 숫자가 바뀌었습니다. 아래 설명은 바뀌기 전 결과 기준입니다.</small>}<Answer text={run.specialistAnswer}/></div>}
    {analysisId && onUpdate && (!run.specialistAnswer || run.specialistAnswerStale) && <p className="custom-explain">
      <button type="button" className="small" disabled={explaining} onClick={explain}>{explaining ? '설명을 쓰는 중…' : run.specialistAnswer ? '설명 다시 쓰기' : 'AI 설명 받기'}</button>
      {!run.specialistAnswer && !explaining && <small> 이 결과의 숫자를 에이전트가 쉬운 말로 풀어 씁니다.</small>}
      {explainError && <small role="alert"> {explainError}</small>}</p>}</>;
  const tables = r.tables.slice(1).map((t,i)=><div key={i}><h4>{t.title}</h4><Table result={{columns:t.columns, rows:t.rows}}/></div>);
  const notes = <>{(r.assumptions.length > 0 || r.notes.length > 0) && <details className="custom-notes"><summary>가정과 주의할 점 · {r.assumptions.length + r.notes.length}개</summary>
      {r.assumptions.length > 0 && <><h4>가정</h4><ul>{r.assumptions.map((a,i)=><li key={i}>{a}</li>)}</ul></>}
      {r.notes.length > 0 && <><h4>주의</h4><ul>{r.notes.map((a,i)=><li key={i}>{a}</li>)}</ul></>}</details>}
    <details className="custom-notes" onToggle={e=>{ if (e.currentTarget.open && code === null) json('/api/specialists?code=' + r.id).then(x=>setCode(x.code)).catch(()=>setCode('코드를 읽지 못했습니다.')); }}>
      <summary>계산 코드 보기</summary><pre className="specialist-code">{code ?? '불러오는 중…'}</pre></details></>;
  const head = <header><Icon name="layers"/> 전문 에이전트 · {r.name} <small>{r.model ? '모델' : '계산'} · v{r.version} · {r.origin === 'local' ? '이 Mac에 추가함' : '직접 설계한 모델'} · {(r.ms/1000).toFixed(1)}초</small></header>;
  // The answer first: the number, the picture, one sentence on trust. How it was made waits behind ‘자세히 보기’.
  if (simple) { const [ok, words] = TRUST(r.validation);
    return <section className="custom-specialist is-simple" aria-label={'전문 에이전트 ' + r.name}>
      <div className={'simple-lead' + (simple.lead > 1 ? ' is-many' : '')}>{r.stats.slice(0, simple.lead).map((s,i)=><div key={i}>{simple.lead > 1 && <small>{s.label}</small>}<b>{s.value}</b><p>{s.note}</p></div>)}</div>
      {origin?.changed && <p className="stale-note" role="status">예측에 쓴 셀이 그 뒤에 다시 계산됐어요. 아래는 이전 값으로 한 예측입니다.</p>}
      {figures(0, 1)}
      <div className="simple-trust" data-ok={ok}><i aria-hidden="true"/><div><b>{words}</b><p>{simple.trust}</p></div></div>
      <details className="simple-more"><summary>자세히 보기 <small>해석 · 예상 방법 · 시험 결과 · 표</small></summary>
        {answer}{cards(r.stats.slice(simple.lead))}{check}{figures(1)}{children}{tables}{source}{inputs}{notes}</details>
    </section>; }
  return <><section className="specialist-card custom-specialist" aria-label={'전문 에이전트 ' + r.name}>
    {head}{check}{source}{inputs}{cards(r.stats)}{figures(0)}
    {r.experience > 0 && <p className="custom-inputs"><small>이 실행을 경험에 더했습니다 · 이 Mac에서 쌓인 경험 {r.experience}건(다음 실행부터 참고)</small></p>}
    {answer}{tables}{notes}
  </section>{children}</>;
}

function Specialist(props) {
  const name = props.run.specialist?.name;
  if (patternNames[name]) return <PatternSpecialist key={name} {...props}/>;
  return name === 'anomaly' ? <AnomalySpecialist {...props}/> : name === 'stattest' ? <StatTestSpecialist {...props}/>
    : name === 'correlation' ? <CorrelationSpecialist {...props}/> : name === 'contribution' ? <ContributionSpecialist {...props}/> : <TimestralSpecialist {...props}/>;
}

function CorrelationSpecialist({run, analysisId, onUpdate}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const result = run.specialistResult?.kind === 'correlation' ? run.specialistResult : null;
  async function approve() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'correlation'})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const top = result?.strongest?.[0];
  return <section className="specialist-card" aria-label="전문 에이전트">
    <header><Icon name="layers"/> 상관 분석 전문 에이전트 · 로컬 계산 <small>{result ? '실행 완료' : '실행 전 확인'}</small></header>
    <ul>
      <li>이 셀 결과(전체 행)의 숫자 열끼리 Pearson r·Spearman ρ와 p값(열 12개까지, 빈 값이 있는 행은 그 짝에서만 제외)</li>
      <li className="local-mark">이 Mac 안에서 계산 · 데이터는 밖으로 보내지 않음 (해석만 선택한 에이전트가 숫자를 읽고 씀)</li>
    </ul>
    {result && run.specialistStale && <p className="stale-note" role="status">이 셀 결과가 바뀌었습니다. 아래 상관은 이전 결과 기준이니 ‘다시 실행’을 눌러 주세요.</p>}
    <button type="button" className="primary" disabled={busy} onClick={approve}>{busy ? '상관 계산 · 결과 해석 중…' : result ? '다시 실행' : '승인하고 실행'}</button>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <div className="stats">
        <Stat strong label="가장 강한 관계" value={top ? `r = ${top.pearson}` : '—'} note={top ? `${top.x} × ${top.y} · p ${pText(top.pearsonP)}` : ''}/>
        <Stat label="열 · 행" value={`${result.columns.length}열`} note={`${result.rows.toLocaleString('ko-KR')}행 기준`}/>
        <Stat label="유의한 짝(p<0.05)" value={`${result.pairs.filter(p=>p.pearsonP !== null && p.pearsonP < 0.05).length} / ${result.pairs.length}`} note="Pearson 기준"/>
      </div>
      <CorrelationGrid result={result}/>
      {run.specialistAnswer && <div className="run-answer"><Answer text={run.specialistAnswer}/></div>}
      <Table result={{columns:['열 1','열 2','n','Pearson r','p','Spearman ρ','p'], rows:result.strongest.map(p=>[p.x, p.y, p.n, p.pearson, p.pearsonP, p.spearman, p.spearmanP])}}/>
      <p><small>{result.engine.source} · {result.ms}ms. 상관은 함께 움직인다는 뜻일 뿐 원인은 아닙니다. 둘 다 시간에 따라 늘면 높게 나올 수 있습니다.</small></p>
    </>}
  </section>;
}

const pText = p => p === null || p === undefined ? '—' : p < 0.0001 ? '< 0.0001' : p.toFixed(4);
function StatTestSpecialist({run, analysisId, onUpdate}) {
  const plan = run.specialist;
  const columns = run.result?.columns ?? [];
  const [groupColumn,setGroup] = useState(columns.includes(plan.groupColumn) ? plan.groupColumn : columns[0] ?? '');
  const [valueColumn,setValue] = useState(columns.includes(plan.valueColumn) ? plan.valueColumn : columns[1] ?? '');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const result = run.specialistResult?.kind === 'stattest' ? run.specialistResult : null;
  async function approve() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'stattest', groupColumn, valueColumn})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const t = result?.test, two = result?.groups.length === 2;
  return <section className="specialist-card" aria-label="전문 에이전트">
    <header><Icon name="layers"/> 통계 검정 전문 에이전트 · 로컬 계산 <small>{result ? '실행 완료' : '실행 전 확인'}</small></header>
    <ul>
      <li>이 셀 결과(전체 행)의 <label>그룹 열 <select value={groupColumn} disabled={busy} onChange={e=>setGroup(e.target.value)}>
        {columns.map(c=><option key={c}>{c}</option>)}</select></label>별로 <label>값 열 <select value={valueColumn} disabled={busy}
        onChange={e=>setValue(e.target.value)}>{columns.map(c=><option key={c}>{c}</option>)}</select></label> 비교 · 한 행이 표본 하나</li>
      <li>2그룹: Welch t-검정 + Mann–Whitney U · 3그룹 이상: 분산분석 + Kruskal–Wallis · 유의수준 0.05</li>
      <li className="local-mark">이 Mac 안에서 계산 · 데이터는 밖으로 보내지 않음 (해석만 선택한 에이전트가 숫자를 읽고 씀)</li>
    </ul>
    {result && run.specialistStale && <p className="stale-note" role="status">이 셀 결과가 바뀌었습니다(다시 계산·코드 수정). 아래 검정은 이전 결과 기준이니 ‘다시 실행’을 눌러 주세요.</p>}
    <button type="button" className="primary" disabled={busy || !groupColumn || !valueColumn || groupColumn === valueColumn} onClick={approve}>{busy ? '검정 · 결과 해석 중…' : result ? '다시 실행' : '승인하고 실행'}</button>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <div className="stats">
        <Stat strong label={t.name + ' p값'} value={pText(t.p)} note={result.significant ? '유의수준 0.05에서 차이 있음' : '유의수준 0.05에서 유의한 차이 없음'}/>
        {two ? <Stat label="평균 차이 (95% 신뢰구간)" value={formatNumber(t.diff)} note={`${formatNumber(t.ci[0])} ~ ${formatNumber(t.ci[1])} · ${result.groups[0].group} − ${result.groups[1].group}`}/>
          : <Stat label="효과 크기 η²" value={String(t.effect.value)} note="집단 차이로 설명되는 분산 비율"/>}
        <Stat label={result.robust.name} value={pText(result.robust.p)} note={result.agree ? '주 검정과 결론 같음' : '주 검정과 결론 다름 — 분포 확인 필요'}/>
      </div>
      <ResultChart result={{columns:[result.groupColumn, '평균'], rows:result.groups.map(g=>[g.group, g.mean])}} chart={{type:'bar', x:result.groupColumn, y:['평균']}}/>
      {run.specialistAnswer && <div className="run-answer"><Answer text={run.specialistAnswer}/></div>}
      <Table result={{columns:['그룹','n','평균','표준편차','중앙값'], rows:result.groups.map(g=>[g.group, g.n, g.mean, g.sd, g.median])}}/>
      <p><small>{t.name} 통계량 {t.statistic}{t.df !== undefined ? ` (자유도 ${t.df})` : ''}{two && t.effect ? ` · ${t.effect.name} ${t.effect.value}` : ''} · {result.ms}ms
        {result.skipped ? ` · 빈 값·숫자 아닌 ${result.skipped}행 제외` : ''}. 유의하다는 것은 우연만으로 보기 어렵다는 뜻이지 원인을 뜻하지는 않습니다. 한 행이 독립된 표본인지 확인하세요.</small></p>
    </>}
  </section>;
}

function PatternSpecialist({run,columns,analysisId,onUpdate}) {
  const {name} = run.specialist;
  const [input,setInput] = useState(run.specialist.inputColumn);
  const [value,setValue] = useState(run.specialist.valueColumn);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const regression = name === 'regression';
  async function approve() {
    setError(''); setBusy(true);
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({name,inputColumn:input,valueColumn:value})})); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const pick = (label,v,set) => <label>{label} <select value={v} disabled={busy} onChange={e=>set(e.target.value)}>{columns.map(c=><option key={c}>{c}</option>)}</select></label>;
  return <section className="specialist-card"><header><Icon name="layers"/> {patternNames[name]} · 이 Mac에서 계산</header>
    <p>{regression ? '원본의 유효한 숫자 쌍 전체로 최소제곱 직선을 맞춥니다. 기울기는 두 값의 연관성을 나타냅니다.' : '관측일별 합계를 두 구간으로 나눕니다. 양쪽에 최소 3일을 두고 평균 차이가 모형 복잡도 기준(BIC)을 충족하는 후보 한 곳을 표시합니다.'}</p>
    {pick(regression ? '설명 변수 X' : '날짜 열',input,setInput)} {pick(regression ? '결과 변수 Y' : '합산할 값',value,setValue)}
    <button type="button" className="primary" disabled={busy || input===value} onClick={approve}>{busy ? '계산·해석 중…' : '승인하고 실행'}</button>
    {error && <p role="alert">{error}</p>}
    {run.specialistResult?.kind===name && <><PatternChart result={run.specialistResult}/>{run.specialistAnswer && <Markdown text={run.specialistAnswer}/>}</>}
  </section>;
}

function ContributionSpecialist({run, columns, analysisId, onUpdate}) {
  const plan = run.specialist;
  const [timeColumn,setTime] = useState(plan.timeColumn);
  const [groupColumn,setGroup] = useState(plan.groupColumn);
  const [valueColumn,setValue] = useState(plan.valueColumn);
  const [weeks,setWeeks] = useState(plan.weeks ?? 4);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const result = run.specialistResult?.kind === 'contribution' ? run.specialistResult : null;
  async function approve() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'contribution', timeColumn, groupColumn, valueColumn, weeks})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const pick = (value, set) => <select value={value} disabled={busy} onChange={e=>set(e.target.value)}>{columns.map(c=><option key={c}>{c}</option>)}</select>;
  const signed = v => formatContribution(v, true);
  const lead = result?.items[0];
  const distinct = new Set([timeColumn, groupColumn, valueColumn]).size === 3;
  return <section className="specialist-card" aria-label="전문 에이전트">
    <header><Icon name="layers"/> 기여도 분해 전문 에이전트 · 로컬 계산 <small>{result ? '실행 완료' : '실행 전 확인'}</small></header>
    <ul>
      <li><label>날짜 열 {pick(timeColumn, setTime)}</label> 기준으로 <label>최근 <select value={weeks} disabled={busy} onChange={e=>setWeeks(Number(e.target.value))}>
        {[1,2,4,8,13,26,52].map(n=><option key={n} value={n}>{n}주</option>)}</select></label>와 그 직전 같은 기간을 비교</li>
      <li><label>값 열 {pick(valueColumn, setValue)}</label>의 합계 변화를 <label>구분 열 {pick(groupColumn, setGroup)}</label>의 값별로 나눔 · 각 부분을 더하면 전체 변화와 정확히 같음</li>
      <li className="local-mark">이 Mac 안에서 계산 · 데이터는 밖으로 보내지 않음 (해석만 선택한 에이전트가 숫자를 읽고 씀)</li>
    </ul>
    <button type="button" className="primary" disabled={busy || !distinct} onClick={approve}>{busy ? '계산 · 결과 해석 중…' : result ? '다시 실행' : '승인하고 실행'}</button>
    {!distinct && <p role="alert">날짜 열·구분 열·값 열을 서로 다르게 골라 주세요.</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <div className="stats">
        <Stat strong label="전체 변화" value={signed(result.totalDelta)} note={`${formatContribution(result.earlier.total)} → ${formatContribution(result.later.total)}${result.totalChangePct !== null ? ` · ${signed(result.totalChangePct)}%` : ''}`}/>
        <Stat label="가장 크게 움직인 곳" value={lead.name} note={`${signed(lead.delta)}${lead.sharePct !== null ? ` · 전체 변화의 ${formatContribution(lead.sharePct)}%` : ''}`}/>
        <Stat label="늘어난 곳 / 줄어든 곳" value={`${result.up} / ${result.down}`} note={`${result.groupColumn} ${result.groups}개 값 중`}/>
      </div>
      <WaterfallChart result={result}/>
      {run.specialistAnswer && <div className="run-answer"><Answer text={run.specialistAnswer}/></div>}
      <Table formatNumber={formatContribution} result={{columns:[result.groupColumn, `직전 ${result.weeks}주`, `최근 ${result.weeks}주`, '변화', '변화 %', '전체 변화에서 %'],
        rows:result.items.map(i=>[i.name, i.before, i.after, i.delta, i.changePct, i.sharePct])}}/>
      <p><small>직전 {result.earlier.from} ~ {result.earlier.to} · 최근 {result.later.from} ~ {result.later.to} · {result.ms}ms
        {result.skipped ? ` · 날짜·숫자로 읽지 못한 ${result.skipped}건 제외` : ''}. 비중은 반대로 움직인 값이 있으면 100%를 넘거나 음수가 될 수 있습니다. 이 결과는 변화가 어디서 났는지이며, 원인은 따로 확인해야 합니다.</small></p>
    </>}
  </section>;
}

function AnomalySpecialist({run, columns, analysisId, onUpdate}) {
  const plan = run.specialist;
  const [timeColumn,setTime] = useState(plan.timeColumn);
  const [valueColumn,setValue] = useState(plan.valueColumn);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const result = run.specialistResult?.kind === 'anomaly' ? run.specialistResult : null;
  async function approve() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'anomaly', timeColumn, valueColumn})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const unit = result?.grain === 'day' ? '일' : '주';
  const top = result ? [...result.anomalies].sort((a,b)=>Math.abs(b.z)-Math.abs(a.z))[0] : null;
  return <section className="specialist-card" aria-label="전문 에이전트">
    <header><Icon name="layers"/> 이상치 전문 에이전트 · 로컬 통계 <small>{result ? '실행 완료' : '실행 전 확인'}</small></header>
    <ul>
      <li><label>날짜 열 <select value={timeColumn} disabled={busy} onChange={e=>setTime(e.target.value)}>
        {columns.map(c=><option key={c}>{c}</option>)}</select></label>과 <label>값 열 <select value={valueColumn} disabled={busy}
        onChange={e=>setValue(e.target.value)}>{columns.map(c=><option key={c}>{c}</option>)}</select></label>을 일(또는 주) 단위 합계로</li>
      <li>앞뒤 7구간의 중앙값과 비교해 로버스트 z 3.5를 넘는 점을 이상치로 (중앙값·MAD라 이상치 자체에 덜 흔들림)</li>
      <li className="local-mark">이 Mac 안에서 계산 · 데이터는 밖으로 보내지 않음 (해석만 선택한 에이전트가 숫자를 읽고 씀)</li>
    </ul>
    <button type="button" className="primary" disabled={busy} onClick={approve}>{busy ? '이상치 계산 · 결과 해석 중…' : result ? '다시 실행' : '승인하고 실행'}</button>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <div className="stats">
        <Stat strong label="이상치" value={`${result.anomalies.length}개`} note={`${result.total}${unit} 중`}/>
        <Stat label="가장 큰 차이" value={top ? (top.diffPct > 0 ? '+' : '') + top.diffPct + '%' : '—'} note={top ? `${top.t} · 기대값 대비` : '없음'}/>
        <Stat label="기준" value={`z > ${result.threshold}`} note={`이웃 ±${result.window}${unit} 중앙값`}/>
      </div>
      <AnomalyChart result={result}/>
      {run.specialistAnswer && <div className="run-answer"><Answer text={run.specialistAnswer}/></div>}
      {result.anomalies.length > 0 && <Table result={{columns:[unit === '일' ? '날짜' : '주차','실제','기대값','차이 %','z','방향'],
        rows:result.anomalies.map(a=>[a.t, a.value, Math.round(a.expected*10)/10, a.diffPct, a.z, a.direction])}}/>}
      <p><small>{result.engine.source} · {result.ms}ms{result.skipped ? ` · 날짜/숫자로 읽지 못한 ${result.skipped}행 제외` : ''}. 이상치는 ‘다른 구간과 다르다’는 표시일 뿐 원인(행사·집계 오류·결측 등)은 데이터로 확인해야 합니다.</small></p>
    </>}
  </section>;
}

function TimestralSpecialist({run, columns, analysisId, onUpdate}) {
  const plan = run.specialist;
  const [timeColumn,setTime] = useState(plan.timeColumn);
  const [valueColumn,setValue] = useState(plan.valueColumn);
  const [mode,setMode] = useState(plan.mode);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const result = run.specialistResult;
  async function approve() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/specialist`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'timestral', timeColumn, valueColumn, mode})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const b = result?.backtest;
  return <section className="specialist-card" aria-label="전문 에이전트">
    <header><Icon name="layers"/> 시계열 전문 에이전트 · Timestral <small>{result ? '실행 완료' : '실행 전 확인'}</small></header>
    <ul>
      <li><label>날짜 열 <select value={timeColumn} disabled={busy} onChange={e=>setTime(e.target.value)}>
        {columns.map(c=><option key={c}>{c}</option>)}</select></label>과 <label>값 열 <select value={valueColumn} disabled={busy}
        onChange={e=>setValue(e.target.value)}>{columns.map(c=><option key={c}>{c}</option>)}</select></label>을 주 단위 합계로</li>
      <li><label><select value={mode} disabled={busy} onChange={e=>setMode(e.target.value)}>
        <option value="backtest">마지막 4주를 가리고 다시 예측해 실제 값과 비교</option>
        <option value="forecast">다음 4주 예측 (P10·P50·P90)</option></select></label></li>
      <li className="local-mark">이 Mac의 로컬 엔진에서 실행 · 데이터는 밖으로 보내지 않음</li>
    </ul>
    <button type="button" className="primary" disabled={busy} onClick={approve}>{busy ? 'Timestral 실행 · 결과 해석 중…' : result ? '다시 실행' : '승인하고 실행'}</button>
    {error && <p role="alert">{error}</p>}
    {result && <>
      {b && <div className="stats">
        <Stat strong label="평균 오차 (Timestral)" value={b.mape + '%'} note={`MAE ${formatNumber(b.mae)}`}/>
        <Stat label="구간 적중" value={`${b.coverage} / ${b.total}주`} note="실제 값이 80% 구간 안에 든 주"/>
        <Stat label="기준(지난주 값 그대로)" value={b.naiveMape + '%'}
          note={b.mape < b.naiveMape ? `Timestral 오차가 ${Math.round((1 - b.mape / b.naiveMape) * 100)}% 작음` : b.mape > b.naiveMape ? '기준이 더 정확했음' : '같음'}/>
      </div>}
      <ForecastChart result={result}/>
      {run.specialistAnswer && <div className="run-answer"><Answer text={run.specialistAnswer}/></div>}
      <Table result={b ? {columns:['주차','실제','예측(P50)','P10','P90','오차 %','구간 안'],
        rows:b.rows.map(r=>[r.week, r.actual, r.p50, r.p10, r.p90, r.errorPct, r.inside ? '안' : '밖'])}
        : {columns:['주차','P10','P50','P90'], rows:result.forecast.map(f=>[f.week, Math.round(f.p10*10)/10, Math.round(f.p50*10)/10, Math.round(f.p90*10)/10])}}/>
      <p><small>컷오프 {result.cutoff} · 입력 {result.weeks}주 · {result.engine.source} ({result.engine.device}) · {Math.round(result.ms/100)/10}초
        {result.skipped ? ` · 날짜/숫자로 읽지 못한 ${result.skipped}행 제외` : ''}{b && b.total < 4 ? ' · 실제 값이 비어 있는 주는 평균에서 뺌' : ''}. 시험 4주는 짧은 기간이라 참고용입니다.</small></p>
    </>}
  </section>;
}

// Natural-language analysis lives in the chat panel: open it with this text ready to send.
function toChat(text) {
  window.dispatchEvent(new CustomEvent('madbi:open-chat'));
  setTimeout(()=>window.dispatchEvent(new CustomEvent('madbi:chat-draft',{detail:{text}})), 200);
}
// ```sql / ```python blocks in a code-help answer, each with the step it is meant for.
function helpBlocks(text, steps) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/```(sql|duckdb|python|py)[^\n]*\n([\s\S]*?)```/gi)) {
    const language = /^(sql|duckdb)$/i.test(m[1]) ? 'sql' : 'python', code = m[2].trim();
    if (!code || code.length > 20000) continue;
    const named = [...text.slice(Math.max(0, m.index - 80), m.index).matchAll(/(\d+)\s*단계/g)].at(-1);
    // No guessing: a step number that does not exist, or no number when several steps share the language, gets no button.
    const same = steps.map((s,i)=>s.language === language ? i : -1).filter(i=>i >= 0);
    const step = named ? Number(named[1]) - 1 : steps.length === 1 ? 0 : same.length === 1 ? same[0] : -1;
    if (step >= 0 && step < steps.length) out.push({step, language, code});
    if (out.length >= 4) break;
  }
  return out;
}
// Questions about the code in an editor, asked while editing it. The answers stay on screen only;
// code in an answer goes into the editor with a button and runs when the user runs it.
function CodeHelp({analysisId, runId, steps, agent, setting = {}, onUseCode, allowLanguageChange = false}) {
  const [thread,setThread] = useState([]);
  const [session,setSession] = useState(null);
  const [text,setText] = useState('');
  const [busy,setBusy] = useState(false);
  const who = AGENT_NAMES[agent] ? agent : 'claude';
  async function ask() {
    const question = text.trim();
    if (!question || busy || !steps.some(s=>s.code.trim())) return;
    setBusy(true); setText('');
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const model = who === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model || undefined;
      const reply = await json(`/api/analyses/${analysisId}/code-help`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({runId, steps:steps.map(({language,code})=>({language,code})), question, session:session ?? undefined, agent:who, model,
          effort:who === 'antigravity' ? undefined : setting.effort || undefined})});
      setSession(reply.session);
      setThread(t=>[...t, {question, answer:reply.text, blocks:helpBlocks(reply.text, steps)}]);
    } catch (failure) { setThread(t=>[...t, {question, error:failure.message}]); }
    finally { setBusy(false); }
  }
  return <div className="code-help">
    {thread.map((item,i)=><div key={i} className="code-help-turn">
      <p className="code-help-q">{item.question}</p>
      {item.answer && <Answer text={item.answer}/>}
      {item.blocks?.filter(b=>allowLanguageChange || steps[b.step]?.language === b.language).map((b,j)=><button type="button" key={j} className="small"
        title="답의 코드를 편집칸에 넣습니다. 실행은 직접 누를 때 됩니다." onClick={()=>onUseCode(b)}>
        이 코드를 {steps.length > 1 ? `${b.step+1}단계 ` : ''}편집칸에 넣기</button>)}
      {item.error && <p role="alert">{item.error}</p>}
    </div>)}
    {busy && <p className="typing">{AGENT_NAMES[who]}가 코드를 읽는 중…</p>}
    <div className="code-help-form">
      <input value={text} disabled={busy} maxLength={2000} aria-label="코드에 대해 물어보기" placeholder="코드에 대해 물어보기" title="예: 이 조건 왜 필요해? 주별로 바꾸려면?"
        onChange={e=>setText(e.target.value)} onKeyDown={e=>{ if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); ask(); } }}/>
      <button type="button" className="small" disabled={busy || !text.trim()} onClick={ask}>물어보기</button>
    </div>
    <small className="code-help-note">{AGENT_NAMES[who]} · 편집칸의 코드를 함께 보냅니다 · 답은 저장되지 않습니다</small>
  </div>;
}

function Code({run, analysisId, onUpdate, setting}) {
  const [steps,setSteps] = useState(run.steps);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>setSteps(run.steps),[run.steps]);
  const edited = JSON.stringify(steps) !== JSON.stringify(run.steps);
  async function rerun() {
    setBusy(true); setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/rerun`,{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({steps})})); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <details className="code-steps"><summary>코드 보기 · {run.steps.length}단계 ({[...new Set(run.steps.map(s=>s.language === 'sql' ? 'SQL' : 'Python'))].join(' + ')})</summary>
    {steps.map((step,i)=>{
      const out = run.outputs?.[i];
      return <div key={i} className="code-step">
        <p><b>{i+1}. {step.language === 'sql' ? 'SQL (DuckDB)' : 'Python'}</b> {step.purpose && <span>· {step.purpose}</span>}
          {out && <small className={out.ok ? 'ok' : 'bad'}> {out.ok ? `${out.ms}ms` : '실패'}</small>}</p>
        <textarea spellCheck={false} value={step.code} rows={Math.min(14, step.code.split('\n').length + 1)}
          onChange={e=>setSteps(steps.map((s,j)=>j === i ? {...s, code:e.target.value} : s))}/>
        {out && !out.ok && <pre className="step-error">{out.error}</pre>}
      </div>;
    })}
    <button type="button" className={edited ? 'primary' : undefined} disabled={busy || !edited} onClick={rerun}>{busy ? '실행 중…' : '수정한 코드로 다시 실행'}</button>{' '}
    {edited && <button type="button" disabled={busy} onClick={()=>setSteps(run.steps)}>고치기 전으로</button>}{' '}
    <span className="code-exports"><a className="small-link" download={`madbi-cell-${run.id}.sql`} href={`/api/analyses/${analysisId}/exports/cell-${run.id}.sql`}>SQL 파일로 저장</a>{' · '}
    <a className="small-link" download={`madbi-cell-${run.id}.py`} href={`/api/analyses/${analysisId}/exports/cell-${run.id}.py`}
      title="duckdb·pandas만 있으면 원본 CSV로 같은 결과를 다시 계산하는 스크립트">Python 재현 스크립트 저장</a></span>
    {error && <p role="alert">{error}</p>}
    <CodeHelp analysisId={analysisId} runId={run.id} steps={steps} agent={run.agent} setting={setting}
      onUseCode={b=>setSteps(steps.map((s,j)=>j === b.step ? {...s, code:b.code} : s))}/>
    <p className="code-note"><small>SQL은 이 Mac의 메모리 안 DuckDB에서, Python은 네트워크와 파일 쓰기를 막은 환경에서 실행합니다. 첫 단계는 원본 표 data, 다음 단계는 직전 결과(prev / rows)를 읽습니다.</small></p>
  </details>;
}

function SaveToWiki({run, analysisId, onOpenWiki}) {
  const [saved,setSaved] = useState(null);
  const [busy,setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { setSaved(await json('/api/wiki/from-run',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({analysisId, runId:run.id})})); }
    catch (failure) { setSaved({error:failure.message}); }
    finally { setBusy(false); }
  }
  if (saved?.slug) return <span className="wiki-saved">위키에 저장됨 · <button type="button" className="link" onClick={()=>onOpenWiki?.(saved.slug)}>{saved.title}</button></span>;
  return <button type="button" className="small" disabled={busy} onClick={save} title="질문·해석·결과 표·코드를 위키 페이지로 저장">
    {busy ? '저장 중…' : saved?.error ? '다시 저장' : '위키에 저장'}</button>;
}

function Revise({run, analysisId, onUpdate, setting}) {
  const [open,setOpen] = useState(false);
  const [explaining,setExplaining] = useState(false);
  // Ask the agent to explain this cell's code and result (the cell itself is not changed).
  async function explain() {
    setExplaining(true); setError('');
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const model = run.agent === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model;
      onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/explain`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({model, effort:run.agent === 'antigravity' ? undefined : setting.effort})}));
    } catch (failure) { setError(failure.message); }
    finally { setExplaining(false); }
  }
  const [instruction,setInstruction] = useState('');
  const [status,setStatus] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function ask(event) {
    event.preventDefault();
    if (!instruction.trim() || busy) return;
    setBusy(true); setError(''); setStatus('요청을 보내는 중…');
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const model = run.agent === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model;
      const response = await fetch(`/api/analyses/${analysisId}/ai-runs/${run.id}/revise`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({instruction, model, effort:run.agent === 'antigravity' ? undefined : setting.effort})});
      const lines = (await response.text()).split('\n').map(l=>{ try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const done = lines.find(e=>e.type === 'run'), failed = lines.find(e=>e.type === 'error');
      if (done) { onUpdate(done.run); setInstruction(''); setOpen(false); } else throw Error(failed?.message || '수정하지 못했습니다.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); setStatus(''); }
  }
  async function resolve(action) {
    setError('');
    try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/revision`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})})); }
    catch (failure) { setError(failure.message); }
  }
  const p = run.pending;
  return <>
    {p && <section className="pending-change" aria-label="제안된 변경">
      <header><Icon name="pencil"/> 제안된 변경 · “{p.instruction}” <small>적용 전에는 원래 셀이 그대로입니다</small></header>
      <h3>{p.title}</h3>
      {p.outputs?.find(o=>!o.ok) && <p role="alert">실행 실패: {p.outputs.find(o=>!o.ok).error}</p>}
      {p.result && <ResultChart result={p.result} chart={p.chart}/>}
      {p.result && <Table result={p.result}/>}
      {p.answer && <div className="run-answer"><Answer text={p.answer}/></div>}
      <details><summary>바뀐 코드 · {p.steps.length}단계</summary>{p.steps.map((step,i)=><div key={i} className="code-step">
        <p><b>{i+1}. {step.language === 'sql' ? 'SQL' : 'Python'}</b>{step.code !== run.steps?.[i]?.code && <small className="changed"> 바뀜</small>} {step.purpose && <span>· {step.purpose}</span>}</p>
        <pre>{step.code}</pre></div>)}</details>
      <div className="pending-actions"><button type="button" className="primary" disabled={!p.result || p.outputs?.some(o=>!o.ok)} title={!p.result || p.outputs?.some(o=>!o.ok) ? '실행되지 않은 제안은 적용할 수 없습니다' : undefined} onClick={()=>resolve('apply')}>적용</button>
        <button type="button" onClick={()=>resolve('discard')}>취소</button></div>
    </section>}
    <div className="revise-row">
      {!open && !p && <button type="button" className="small" onClick={()=>setOpen(true)}><Icon name="pencil"/> 에이전트에게 수정 요청</button>}
      {!open && !p && run.steps?.length > 0 && <button type="button" className="small" disabled={explaining} title="에이전트가 이 셀의 코드와 결과 읽는 법을 설명합니다. 셀은 바뀌지 않습니다."
        onClick={explain}>{explaining ? '설명 쓰는 중…' : run.explanation ? '코드 설명 다시 받기' : '코드 설명'}</button>}
      {run.history?.length > 0 && !p && <button type="button" className="small" title="마지막으로 적용한 수정 전으로 돌아갑니다"
        onClick={()=>resolve('undo')}>↺ 되돌리기 ({run.history.length})</button>}
      {run.lastInstruction && !p && <small>마지막 수정: “{run.lastInstruction}”</small>}
    </div>
    {open && <form className="revise-form" onSubmit={ask}>
      <input value={instruction} disabled={busy} autoFocus maxLength={2000} onChange={e=>setInstruction(e.target.value)}
        placeholder="예: 월별 대신 분기별로, 상위 5개만, 선 차트로 바꿔줘"/>
      <button type="submit" className="primary" disabled={busy || !instruction.trim()}>{busy ? '고치는 중…' : '요청'}</button>
      <button type="button" disabled={busy} onClick={()=>setOpen(false)}>닫기</button>
      {status && <small className="typing">{status}</small>}
    </form>}
    {run.explanation && <details className="cell-explanation" open={explaining ? undefined : true}>
      <summary>코드 설명 <small>· {new Date(run.explanation.at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small>
        <button type="button" className="link" onClick={async e=>{ e.preventDefault(); try { onUpdate(await json(`/api/analyses/${analysisId}/ai-runs/${run.id}/explain`,{method:'DELETE'})); } catch (failure) { setError(failure.message); } }}>지우기</button></summary>
      {run.explanation.stale && <small className="explanation-stale">이 설명을 받은 뒤 코드가 바뀌었습니다. ‘코드 설명 다시 받기’로 새로 받을 수 있습니다.</small>}
      <Answer text={run.explanation.text}/></details>}
    {error && <p role="alert">{error}</p>}
  </>;
}

function NoteCard({run, number, analysisId, onUpdate, onMove, onDelete, first, last}) {
  const [editing,setEditing] = useState(!run.text);
  const [text,setText] = useState(run.text ?? '');
  async function save() {
    const saved = await json(`/api/analyses/${analysisId}/ai-runs/note`,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:run.id, text})}).catch(()=>null);
    if (saved) { onUpdate(saved); setEditing(false); }
  }
  return <article className="run-card note-card" id={'ai-run-'+run.id}>
    <p className="run-meta">메모 · 셀 {String(number).padStart(2,'0')}
      <span className="run-actions">
        {!editing && <button type="button" className="small" onClick={()=>setEditing(true)}>편집</button>}
        <button type="button" className="small icon" aria-label="셀 위로" disabled={first} onClick={()=>onMove(-1)}><Icon name="arrow-up"/></button>
        <button type="button" className="small icon" aria-label="셀 아래로" disabled={last} onClick={()=>onMove(1)}><Icon name="arrow-down"/></button>
        <button type="button" className="small icon" aria-label="셀 삭제" onClick={onDelete}><Icon name="x"/></button></span></p>
    {editing ? <div className="note-editor">
      <textarea rows={Math.max(4, text.split('\n').length + 1)} value={text} autoFocus onChange={e=>setText(e.target.value)}
        placeholder="분석 사이에 남길 메모 (Markdown). 예: ## 결론, - 서울이 전체의 40%"/>
      <div><button type="button" className="primary" onClick={save} disabled={!text.trim()}>저장</button>
        {run.text && <button type="button" onClick={()=>{ setText(run.text); setEditing(false); }}>취소</button>}</div>
    </div> : <Markdown text={run.text}/>}
  </article>;
}

// The custom specialists (MAD family), loaded once for every cell's picker.
let customModelsLoaded = null;
// The workbench (bottom bar) edits the picked cell: the request goes to the cell's own agent as a revision,
// shown in the cell as a proposal to apply or cancel (the cell is unchanged until applied).
function WorkbenchEdit({run, number, analysisId, setting, onUpdate, onClear}) {
  const [text,setText] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const box = useRef(null);
  useEffect(()=>{ setText(''); setError(''); box.current?.focus(); },[run.id]);
  const label = `셀 ${String(number).padStart(2,'0')} · ${run.title}`;
  const show = sel => document.querySelector(`#ai-run-${run.id} ${sel}`)?.scrollIntoView({block:'center', behavior:'smooth'});
  const editable = !run.custom && run.kind !== 'note' && run.steps?.length > 0;
  async function send(event) {
    event.preventDefault();
    if (!text.trim() || busy || !editable) return;
    setBusy(true); setError('');
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting?.effort];
      const model = run.agent === 'antigravity' ? (setting?.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting?.model;
      const response = await fetch(`/api/analyses/${analysisId}/ai-runs/${run.id}/revise`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({instruction:text, model, effort:run.agent === 'antigravity' ? undefined : setting?.effort})});
      const lines = (await response.text()).split('\n').map(l=>{ try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const done = lines.find(e=>e.type === 'run'), failed = lines.find(e=>e.type === 'error');
      if (!done) throw Error(failed?.message || '수정하지 못했습니다.');
      onUpdate(done.run); setText(''); setTimeout(()=>show('.pending-change'), 120);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <div className="workbench-edit">
    <div className="workbench-target"><Icon name="pencil" size={14}/><b>{label}</b> 수정 중
      <button type="button" className="link small-link" onClick={()=>show('h2')}>셀로 가기</button>
      <button type="button" className="link small-link" aria-label="선택 해제" title="선택 해제 (Esc)" onClick={onClear}>선택 해제</button></div>
    {!editable ? <p className="workbench-note"><small>{run.custom ? '전문 에이전트 셀은 여기서 고칠 수 없습니다. 셀의 ‘입력’을 바꿔 다시 실행해 주세요.' : '코드가 있는 분석 셀만 고칠 수 있습니다.'}</small></p>
      : run.pending ? <p className="workbench-note"><small>이 셀에 적용 전 제안이 있습니다.</small> <button type="button" className="small" onClick={()=>show('.pending-change')}>제안 보러 가기</button></p>
      : <div className="workbench-form">{/* inside the composer's own form: no nested form, Enter sends */}
        <input ref={box} value={text} disabled={busy} maxLength={2000} onChange={e=>setText(e.target.value)}
          onKeyDown={e=>{ if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') send(e); if (e.key === 'Escape' && !text) onClear(); }}
          placeholder="이 셀을 어떻게 바꿀까요? 예: 막대 차트로, 2026년만, 상위 5개만"/>
        <button type="button" className="primary" disabled={busy || !text.trim()} onClick={send}>{busy ? '고치는 중…' : '이 셀 수정'}</button>
      </div>}
    {busy && <small className="typing">{AGENT_NAMES[run.agent] ?? '에이전트'}가 이 셀을 고치는 중… 끝나면 셀에 ‘제안된 변경’이 나옵니다(적용 전에는 그대로).</small>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function useCustomModels() {
  const [list,setList] = useState([]);
  useEffect(()=>{ customModelsLoaded ??= json('/api/specialists').then(r=>r.custom ?? []).catch(()=>[]); customModelsLoaded.then(setList); },[]);
  return list;
}
// The cell's less used actions behind one button. A pick closes it, except where the item answers in place (data-stay).
function CellMenu({children}) {
  const [open,setOpen] = useState(false), box = useRef(null);
  useEffect(()=>{ if (!open) return;
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false); }, key = e => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return ()=>{ document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); }; },[open]);
  return <span className="cell-menu" ref={box}><button type="button" className="small" aria-expanded={open} onClick={()=>setOpen(o=>!o)}>더 보기 <Icon name="chevron-down" size={13}/></button>
    {open && <div className="cell-menu-list" onClick={e=>{ if (e.target.closest('button') && !e.target.closest('[data-stay]')) setOpen(false); }}>{children}</div>}</span>;
}

function RunCard({run, number, columns, analysisId, onUpdate, onOpenWiki, onMove, onDelete, first, last, setting, onBoard, onToggleBoard, onSuggest, onMetric, origin, selected = false, onSelect = null}) {
  const customModels = useCustomModels();
  const recolor = useRecolor(analysisId, run, onUpdate);
  // Folding hides the body (chart, table, answer, code) and keeps the title row.
  // A middle step of a pipeline starts folded: its table is only there for the next step.
  const [folded,setFolded] = useState(Boolean(run.pipeline && run.pipeline.step < run.pipeline.total && run.result));
  useEffect(()=>{ const all = e => setFolded(Boolean(e.detail?.folded)); window.addEventListener('madbi:fold-all', all); return ()=>window.removeEventListener('madbi:fold-all', all); },[]);
  const failed = run.outputs?.find(o=>!o.ok);
  // A click on the card (not on its buttons, fields or links) picks it for editing in the workbench below.
  const pick = e => { if (!onSelect || e.target.closest('button, input, select, textarea, a, summary, label, [contenteditable="true"], .chart-tip')) return; onSelect(run.id); };
  return <article className={'run-card' + (folded ? ' is-folded' : '') + (run.custom || run.specialistResult ? ' is-specialist' : '') + (selected ? ' is-selected' : '')} id={'ai-run-'+run.id} onClick={pick}>
    <p className="run-caption">셀 {String(number).padStart(2,'0')} · {run.specialistResult?.simple ? (run.specialistResult.from ? `셀 ${String(origin?.number ?? run.specialistResult.from.number).padStart(2,'0')}의 결과로 예측` : '원본 전체로 예측') : run.question}</p>
    <div className="run-head"><EditableTitle value={run.title} label="셀 제목" onSave={title=>window.dispatchEvent(new CustomEvent('madbi:rename-cell',{detail:{id:run.id, title}}))}/>
      <span className="run-actions">
        <button type="button" className={'small board-toggle' + (onBoard ? ' is-on' : '')} aria-pressed={onBoard} title={onBoard ? '누르면 대시보드에서 뺍니다' : '대시보드 탭에 이 셀을 보여 줍니다'} onClick={onToggleBoard}>{onBoard ? '✓ 대시보드' : '대시보드에 넣기'}</button>
        <CellMenu>
          {run.result && <button type="button" onClick={()=>{ window.dispatchEvent(new CustomEvent('madbi:current-result',{detail:{question:run.question, label:`셀 ${String(number).padStart(2,'0')} · ${run.title}`,
            columns:run.result.columns, rows:run.result.rows, executionId:run.id, sourceId:run.sourceId, truncated:run.result.truncated}}));
            window.dispatchEvent(new CustomEvent('madbi:open-chat')); }}>이 결과로 대화하기</button>}
          {run.result && customModels.filter(m=>m.shown).map(m=><button type="button" key={m.id} title="이 셀의 결과로 예측을 대화로 시작합니다" onClick={()=>{ window.dispatchEvent(new CustomEvent('madbi:open-chat'));
            window.dispatchEvent(new CustomEvent('madbi:specialist-chat',{detail:{id:m.id, cell:run.id, number, name:m.name}})); }}>{m.name.split(' · ')[0]}으로 예측하기</button>)}
          {run.result && <button type="button" onClick={()=>onMetric(run.id)}>이 셀로 지표 만들기</button>}
          {run.result && <span data-stay><EvalButton analysisId={analysisId} run={run}/></span>}
          <span data-stay><SaveToWiki run={run} analysisId={analysisId} onOpenWiki={onOpenWiki}/></span>
          <hr/>
          <button type="button" disabled={first} onClick={()=>onMove(-1)}>위로 옮기기</button>
          <button type="button" disabled={last} onClick={()=>onMove(1)}>아래로 옮기기</button>
          <button type="button" className="is-danger" onClick={onDelete}>셀 지우기</button>
          <small className="cell-menu-info">{run.model ? run.model + ' · ' : ''}원본 {run.rows.toLocaleString('ko-KR')}행 {run.manual ? '' : run.freshSession ? '· 새 세션' : '· 이어진 세션'} <ContextMeter usage={run.context} label="이 분석 세션 컨텍스트"/></small>
        </CellMenu>
        <button type="button" className="small icon" title={folded ? '펼치기' : '접기'} aria-label={folded ? '셀 펼치기' : '셀 접기'} aria-expanded={!folded}
          onClick={()=>setFolded(f=>!f)}><Icon name={folded ? 'chevron-right' : 'chevron-down'}/></button></span></div>
    <p className="run-meta">{run.custom ? <><Icon name="layers" size={14}/> {run.specialistResult?.name?.split(' · ')[0] ?? '전문 에이전트'}</> : run.manual ? <><Icon name="pencil" size={14}/> 직접 작성</> : <><AgentMark id={run.agent} size={14}/> {AGENT_NAMES[run.agent]}</>}
      {run.result ? ` · 결과 ${run.result.truncated && run.result.total ? run.result.total.toLocaleString('ko-KR') : run.result.rows.length}${run.result.truncated && !run.result.total ? '+' : ''}행` : ''}{run.editedAt ? ' · 코드 수정됨' : ''}
      {run.usesParams ? ' · 파라미터 사용' : ''}{run.pipeline ? ` · 파이프라인 ${run.pipeline.step}/${run.pipeline.total}` : ''}{run.usesCells ? ' · 앞 셀 참조' : ''}{run.recomputedAt ? ' · 다시 계산됨' : ''}{run.readsRaw === 'unasked' ? ' · 정리본이 아니라 원본을 읽음' : ''}</p>
    {run.wikiUsed?.length > 0 && <p className="wiki-used"><small>참고한 위키 · {run.wikiUsed.map((w,i)=>w.slug
      ? <button type="button" className="link" key={w.slug} onClick={()=>onOpenWiki?.(w.slug)}>{w.title}</button>
      : <span key={'ref' + i} title={`참고 볼트 ‘${w.vault ?? ''}’의 노트(읽기 전용)`}>{w.title} <i>({w.vault})</i>{' '}</span>)}</small></p>}
    {failed && <p role="alert">{failed.index + 1}단계 실행 실패: {failed.error}</p>}
    {(body => run.specialistResult?.kind === 'custom' ? <CustomSpecialist run={run} origin={origin} analysisId={analysisId} onUpdate={onUpdate}>{body}</CustomSpecialist> : body)(<>
    {run.result && <div data-chart-box><ResultChart result={run.result} chart={run.chart} formats={formatsOf(run.tableView)} onColor={recolor}/>
      <div className="chart-tools">{run.result.columns.length > 0 && <ChartEditor run={run} analysisId={analysisId} onUpdate={onUpdate}/>}
        {run.chart && run.chart.type !== 'none' && <SaveChart title={run.title}/>}</div></div>}
    {run.result && <CellTable run={run} analysisId={analysisId} onUpdate={onUpdate}/>}</>)}
    {run.roundCopy && !run.answer && <p className="run-note"><small>이전 회차 해석은 옮기지 않음 · 필요하면 ‘에이전트에게 수정 요청’</small></p>}
    {run.answer && <div className={'run-answer' + (run.answerStale ? ' is-stale' : '')}>
      {run.answerStale && <small>{run.answerStale === 'recompute' ? '파라미터를 바꿔 다시 계산했습니다. 아래 해석은 바꾸기 전 결과 기준입니다(‘수정 요청’으로 새로 쓰게 할 수 있습니다).'
        : '코드를 수정해 다시 실행했습니다. 아래 해석은 수정 전 결과 기준입니다.'}</small>}
      <Answer text={run.answer}/></div>}
    {run.suggestions?.length > 0 && onSuggest && <p className="suggestions"><small>이어서 →</small>
      {run.suggestions.map(s=><button type="button" key={s} className="chip" title="오른쪽 대화 칸에 넣습니다(바로 실행하지 않음)" onClick={()=>onSuggest(s)}>{s}</button>)}</p>}
    {run.note && <p className="run-note"><small>{run.note}</small></p>}
    {!run.custom && <Revise run={run} analysisId={analysisId} onUpdate={onUpdate} setting={setting ?? {}}/>}
    {run.specialist && <Specialist run={run} columns={columns} analysisId={analysisId} onUpdate={onUpdate}/>}
    {run.steps?.length > 0 && <Code run={run} analysisId={analysisId} onUpdate={onUpdate} setting={setting ?? {}}/>}
  </article>;
}

export default function AiAnalysis({analysisId, columns, onRuns, onOpenWiki, sourceName, tables}) {
  const [pipeWindow,setPipeWindow] = useState(false);
  useEffect(()=>{ const open = ()=>setPipeWindow(true); window.addEventListener('madbi:open-pipeline', open); return ()=>window.removeEventListener('madbi:open-pipeline', open); },[]);
  const [view,setView] = useState('notebook');
  const [family,setFamily] = useState(null);
  const [roundSettings,setRoundSettings] = useState(null);
  const [compareVersion,setCompareVersion] = useState(0);
  // A chat answer's ‘근거 N건 보기’: show the comparison with that answer's metric group.
  const [compareOpen,setCompareOpen] = useState(null);
  useEffect(()=>{
    const show = e => { if (e.detail?.analysisId === analysisId) { setCompareOpen({...e.detail}); setView('compare'); } };
    window.addEventListener('madbi:compare-open', show); return ()=>window.removeEventListener('madbi:compare-open', show);
  },[analysisId]);
  const [allFolded,setAllFolded] = useState(false);
  const [runs,setRuns] = useState([]);
  const [loaded,setLoaded] = useState(false);
  // The cell picked for editing in the workbench (by clicking it here or in the left list). Esc lets go.
  const [selected,setSelected] = useState(null);
  useEffect(()=>{ setSelected(null); },[analysisId]);
  useEffect(()=>{ const pick = e => { if (e.detail?.id) setSelected(e.detail.id); };
    const key = e => { if (e.key === 'Escape' && !e.target?.closest?.('input, textarea, select, [role=dialog]')) setSelected(null); };
    window.addEventListener('madbi:select-cell', pick); window.addEventListener('keydown', key);
    return ()=>{ window.removeEventListener('madbi:select-cell', pick); window.removeEventListener('keydown', key); }; },[]);
  useEffect(()=>{
    if (!loaded) return;
    const params = new URLSearchParams(location.search);
    if (['report','compare'].includes(params.get('view'))) setView(params.get('view'));
    if (params.get('view') === 'compare' && /^[0-9a-f-]{36}$/.test(params.get('metricId') ?? '')) {
      let group = {}; try { group = JSON.parse(params.get('group') ?? '{}'); } catch {}
      const n = Number(params.get('n'));
      setCompareOpen({analysisId, metricId:params.get('metricId'), group:group && typeof group === 'object' && !Array.isArray(group) ? group : {},
        label:(params.get('label') ?? '').slice(0,200), kind:['count','sum','ratio'].includes(params.get('kind')) ? params.get('kind') : 'count',
        ...(params.has('n') && Number.isSafeInteger(n) ? {rowTotal:n} : {})});
    }
    const id = params.get('cell');
    if (id && /^[a-f0-9-]{36}$/.test(id)) {
      const card = document.getElementById('ai-run-'+id);
      card?.scrollIntoView({block:'center'});
      if (card) { card.tabIndex=-1; card.focus({preventScroll:true}); }
    }
  },[loaded,analysisId]);
  const [question,setQuestion] = useState('');
  const [agent,setAgent] = useState('codex');
  const [prefs,setPrefs] = useState({});
  const [progress,setProgress] = useState(null);
  const [error,setError] = useState('');
  const [fresh,setFresh] = useState(false);
  useNumberPrefs();
  const [exploreCount,setExploreCount] = useState(4);
  // The request box floats over the notebook: it stays one line tall until the pointer or the keyboard is in it.
  const [composerOpen,setComposerOpen] = useState(false);
  // A request that was cut off when the app quit: offered again, never re-run by itself.
  const [interrupted,setInterrupted] = useState(null);
  const dropInterrupted = () => { setInterrupted(null); fetch(`/api/analyses/${analysisId}/ai-runs/active`,{method:'DELETE'}).catch(()=>{}); };
  useEffect(()=>{
    json('/api/settings').then(r=>setExploreCount(r?.settings?.exploreCount ?? 4)).catch(()=>{});
    const changed = e => setExploreCount(e.detail?.exploreCount ?? 4);
    const picked = e => { if (AGENT_NAMES[e.detail] && !active.current) setAgent(e.detail); };
    window.addEventListener('madbi:settings', changed); window.addEventListener('madbi:default-agent', picked);
    return ()=>{ window.removeEventListener('madbi:settings', changed); window.removeEventListener('madbi:default-agent', picked); };
  },[]);
  const active = useRef(null);
  const end = useRef(null);
  useEffect(()=>{
    json(`/api/analyses/${analysisId}/ai-runs`).then(setRuns).catch(()=>{}).finally(()=>setLoaded(true));
    json('/api/agents/prefs').then(p=>{ setPrefs(p ?? {}); if (AGENT_NAMES[p?.agent]) setAgent(p.agent); }).catch(()=>{});
    // A request started before leaving this screen keeps running on the server: pick it up again.
    json(`/api/analyses/${analysisId}/ai-runs/active`).then(state=>{
      if (state?.job) follow(state.job);
      else if (state?.interrupted) setInterrupted(state.interrupted);
      else if (state?.failed) setError(`자리를 비운 사이 분석이 실패했습니다${state.failed.question ? ` (“${state.failed.question.slice(0, 40)}”)` : ''}: ${state.failed.message}`);
    }).catch(()=>{});
    // Leaving the screen only stops listening; the server finishes the request and saves the cell.
    return ()=>{ active.current?.stop(); active.current = null; };
  },[analysisId]);
  function follow(job) {
    if (active.current) return;
    let stopped = false, seen = job.done ?? 0;
    const url = `/api/analyses/${analysisId}/ai-runs/active`;
    const show = j => setProgress(p=>({status:j.stopping ? '중단하는 중…' : j.status, plan:j.plan, questions:j.questions, explore:j.kind === 'explore', question:j.question, background:true}));
    const reload = () => json(`/api/analyses/${analysisId}/ai-runs`).then(setRuns).catch(()=>{});
    active.current = {stop(){ stopped = true; }, cancel(){ fetch(url,{method:'DELETE'}).catch(()=>{}); setProgress(p=>p && {...p, status:'중단하는 중…'}); }};
    if (AGENT_NAMES[job.agent]) setAgent(job.agent);
    show(job);
    (async()=>{
      while (!stopped) {
        await new Promise(r=>setTimeout(r, 1500));
        const state = await json(url).catch(()=>null);
        if (stopped) return;
        if (!state) continue;
        if (state.job) { show(state.job); if (state.job.done !== seen) { seen = state.job.done; reload(); } continue; }
        await reload();
        if (stopped) return;
        active.current = null; setProgress(null);
        if (state.failed) { setError('분석이 실패했습니다: ' + state.failed.message); fetch(url,{method:'DELETE'}).catch(()=>{}); }
        return;
      }
    })();
  }
  // What the ‘중단’ button and leaving the screen do for a request this screen started itself.
  const streaming = controller => ({stop(){ controller.abort(); },
    cancel(){ fetch(`/api/analyses/${analysisId}/ai-runs/active`,{method:'DELETE'}).catch(()=>{}); controller.abort(); }});
  async function started(response, fallback) {
    if (response.status === 409) { const state = await json(`/api/analyses/${analysisId}/ai-runs/active`).catch(()=>null);
      active.current = null; if (state?.job) { follow(state.job); return false; } }
    if (!response.ok || !response.body) throw Error((await response.json().catch(()=>null))?.error || fallback);
    return true;
  }
  useEffect(()=>{ onRuns?.(runs); },[runs, onRuns]);
  const setting = prefs[agent] ?? {};
  // Model and reasoning level of the chosen agent, changed right here (shared with the chat panel).
  const [agyNames,setAgyNames] = useState(null);
  useEffect(()=>{ json('/api/agents/models').then(body=>setAgyNames(body?.models ?? [])).catch(()=>setAgyNames([]));
    const take = e => { if (e.detail && e.detail.from !== 'analysis') setPrefs(e.detail.prefs); };
    window.addEventListener('madbi:prefs', take); return ()=>window.removeEventListener('madbi:prefs', take); },[]);
  const modelList = modelsFor(agent, agyNames);
  const chosenModel = modelList.find(m=>m[0] === setting.model) ?? null;
  const effortList = chosenModel?.[2] ?? [];
  function changeSetting(patch) {
    const next = {...prefs, [agent]:{...(prefs[agent] ?? {}), ...patch}};
    setPrefs(next);
    window.dispatchEvent(new CustomEvent('madbi:prefs',{detail:{from:'analysis', prefs:next}}));
    fetch('/api/agents/prefs',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)}).catch(()=>{});
  }
  // Tab in the request box fills a suggested request; Tab again moves to the next one.
  // Suggestions: the latest cell's ‘이어서’ questions first, then examples from this table's columns.
  const examples = useExamples(analysisId);
  const hints = [...new Set([...(runs.findLast(r=>r.suggestions?.length)?.suggestions ?? []), ...examples])].slice(0, 6);
  function completeWithTab(event) {
    if (event.key !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent?.isComposing || !hints.length) return;
    const at = hints.indexOf(question);
    if (question.trim() && at < 0) return;   // the user's own text: Tab moves focus as usual
    event.preventDefault();
    setQuestion(hints[(at + 1) % hints.length]);
  }

  const [tutor,setTutor] = useState(false);
  const [turns,setTurns] = useState(null);
  const [learningInput,setLearningInput] = useState('');
  const [tutorBusy,setTutorBusy] = useState(false);
  const tutorUrl = `/api/analyses/${analysisId}/tutor`;
  useEffect(()=>{
    if (!tutor) return;
    let current = true;
    setTurns(null);
    json(tutorUrl).then(items=>{ if (current) setTurns(items); })
      .catch(e=>{ if (current) setError(e.message); });
    return ()=>{ current = false; };
  },[tutor,tutorUrl]);

  async function submit(event) {
    event.preventDefault();
    if (!tutor) return;   // natural-language analysis is asked in the chat panel
    if (!learningInput.trim() || !turns || tutorBusy) return;
    setTutorBusy(true); setError('');
    try {
      const model = agent === 'antigravity' ? chosenModel?.[5]?.[setting.effort ?? ''] : setting.model;
      const items = await json(tutorUrl,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({agent, model, effort:agent === 'antigravity' ? undefined : setting.effort,
          revision:turns.length, question:learningInput})});
      setTurns(items); setLearningInput('');
    } catch (e) { setError(e.message); }
    finally { setTutorBusy(false); }
  }
  const [manual,setManual] = useState(null);
  async function runManual() {
    if (!manual?.code.trim() || manual.busy) return;
    setManual(m=>({...m, busy:true, error:''}));
    try {
      const created = await json(`/api/analyses/${analysisId}/ai-runs/manual`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({language:manual.language, code:manual.code, agent})});
      setRuns(r=>[...r, created]); setManual(null);
    } catch (e) { setManual(m=>({...m, busy:false, error:e.message})); }
  }
  // Also started from the chat panel (‘분석 셀로 실행’).
  useEffect(()=>{
    const start = e => { const {question:text, agent:who} = e.detail ?? {};
      if (typeof text !== 'string' || !text.trim() || active.current) return;
      if (AGENT_NAMES[who]) setAgent(who);
      setQuestion(text); run(text, AGENT_NAMES[who] ? who : agent); };
    window.addEventListener('madbi:run-analysis', start);
    return ()=>window.removeEventListener('madbi:run-analysis', start);
  });
  // The chat panel shows these cells inside its answers, and starts requests this screen follows.
  useEffect(()=>{ if (loaded) window.dispatchEvent(new CustomEvent('madbi:runs',{detail:{analysisId, runs}})); },[analysisId, runs, loaded]);
  useEffect(()=>{
    const followJob = () => json(`/api/analyses/${analysisId}/ai-runs/active`).then(state=>{ if (state?.job) follow(state.job); }).catch(()=>{});
    const reveal = e => { const id = e.detail?.id; if (!id) return; setView('notebook');
      setTimeout(()=>{ const card = document.getElementById('ai-run-' + id); if (!card) return;
        card.scrollIntoView({block:'start', behavior:'smooth'}); card.classList.add('is-revealed'); setTimeout(()=>card.classList.remove('is-revealed'), 1800); }, 80); };
    // The chat's request ended: stop showing it as running without waiting for the next poll.
    const jobDone = () => json(`/api/analyses/${analysisId}/ai-runs/active`).then(state=>{ if (state?.job || !progress?.background) return;
      active.current?.stop(); active.current = null; setProgress(null); json(`/api/analyses/${analysisId}/ai-runs`).then(list=>{
        const had = new Set(runsRef.current.map(r=>r.id)), made = list.filter(r=>!had.has(r.id)); setRuns(list);
        if (made.length && view === 'notebook') reveal({detail:{id:made[0].id}}); }).catch(()=>{}); }).catch(()=>{});
    // A custom specialist chosen in the header made a cell.
    const made = e => { const run = e.detail?.run; if (!run?.id || run.analysisId !== analysisId) return;
      // Run on a cell's result: the new cell goes right below that cell.
      const under = run.specialistResult?.from?.id;
      setRuns(r=>{ if (r.some(x=>x.id === run.id)) return r; const at = under ? r.findIndex(x=>x.id === under) : -1;
        const next = at < 0 ? [...r, run] : [...r.slice(0, at + 1), run, ...r.slice(at + 1)];
        return next; });   // the server saved the same order
      setTimeout(()=>reveal({detail:{id:run.id}}), 120); };
    window.addEventListener('madbi:specialist-run', made);
    window.addEventListener('madbi:follow-job', followJob); window.addEventListener('madbi:reveal-cell', reveal); window.addEventListener('madbi:job-done', jobDone);
    return ()=>{ window.removeEventListener('madbi:follow-job', followJob); window.removeEventListener('madbi:reveal-cell', reveal); window.removeEventListener('madbi:job-done', jobDone); window.removeEventListener('madbi:specialist-run', made); };
  });
  // Opened from a chat card of this analysis while another analysis was on screen.
  useEffect(()=>{ const id = new URLSearchParams(window.location.search).get('cell');
    if (loaded && id && /^[a-f0-9-]{36}$/.test(id)) setTimeout(()=>window.dispatchEvent(new CustomEvent('madbi:reveal-cell',{detail:{id}})), 300); },[loaded]);
  // Code from a chat answer goes into the ‘+ 코드’ editor for the user to check and run.
  useEffect(()=>{
    const fill = e => { const {language, code} = e.detail ?? {};
      if (!['sql','python'].includes(language) || typeof code !== 'string' || active.current) return;
      setManual({language, code, busy:false, error:''});
      setTimeout(()=>document.querySelector('.manual-cell textarea')?.focus(), 60); };
    window.addEventListener('madbi:code-cell', fill);
    return ()=>window.removeEventListener('madbi:code-cell', fill);
  });
  // saved: the model, reasoning and session choice of a request being run again as it was first sent.
  async function run(raw, agent, saved) {
    const text = raw.trim();
    const setting = prefs[agent] ?? {};
    if (!text || active.current) return;
    const controller = new AbortController();
    const mine = active.current = streaming(controller);
    setInterrupted(null);
    setError(''); setProgress({status:'요청을 보내는 중…', plan:null});
    try {
      // Antigravity's model name carries its reasoning level; the chat panel stores the family + level.
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const model = agent === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model;
      const response = await fetch(`/api/analyses/${analysisId}/ai-runs`,{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(saved ? {question:text, agent, model:saved.model, effort:saved.effort, freshSession:Boolean(saved.freshSession)}
          : {question:text, agent, model, effort:agent === 'antigravity' ? undefined : setting.effort, freshSession:fresh})});
      if (!(await started(response, '분석을 시작하지 못했습니다.'))) return;
      await readEvents(response);
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally { if (active.current === mine) { active.current = null; setProgress(null); } }
  }
  async function readEvents(response) {
    const reader = response.body.getReader(); const decoder = new TextDecoder();
    let buffer = '', done = false;
    while (!done) {
      const chunk = await reader.read(); done = chunk.done;
      buffer += decoder.decode(chunk.value ?? new Uint8Array(), {stream:!done});
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0,at); buffer = buffer.slice(at+1);
        let item; try { item = JSON.parse(line); } catch { continue; }
        if (item.type === 'status') setProgress(p=>({...p, status:item.text}));
        if (item.type === 'plan') setProgress(p=>({...p, plan:item.plan}));
        if (item.type === 'questions') setProgress(p=>({...p, questions:item.questions}));
        if (item.type === 'run') { setRuns(r=>[...r, item.run]); setQuestion(''); setFresh(false); setProgress(p=>({...p, plan:null}));
          setTimeout(()=>document.getElementById('ai-run-'+item.run.id)?.scrollIntoView({behavior:'smooth', block:'start'}), 60); }
        if (item.type === 'error') setError(item.message);
      }
    }
  }
  // Auto explore: the agent picks a few first questions and each becomes a cell.
  async function exploreAll(who, saved) {
    if (active.current) return;
    const use = typeof who === 'string' && AGENT_NAMES[who] ? who : agent;   // also called as a click handler
    const setting = prefs[use] ?? {};
    const controller = new AbortController();
    const mine = active.current = streaming(controller);
    setInterrupted(null);
    setError(''); setProgress({status:'자동 탐색을 시작하는 중…', plan:null, explore:true});
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const model = use === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model;
      const response = await fetch(`/api/analyses/${analysisId}/explore`,{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(saved ? {agent:use, model:saved.model, effort:saved.effort, count:saved.count ?? exploreCount}
          : {agent:use, model, effort:use === 'antigravity' ? undefined : setting.effort, count:exploreCount})});
      if (!(await started(response, '자동 탐색을 시작하지 못했습니다.'))) return;
      await readEvents(response);
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally { if (active.current === mine) { active.current = null; setProgress(null); } }
  }
  const update = run => setRuns(r=>r.map(x=>x.id === run.id ? run : x));
  // Dashboard: cells chosen by the user; until then every cell with a result or
  // code (a cell whose recompute failed stays, showing why, instead of vanishing).
  const chosen = runs.some(r=>r.onDashboard !== null && r.onDashboard !== undefined);
  const board = new Set(runs.filter(r=>chosen ? r.onDashboard : ((r.result || r.specialistResult || r.steps?.length) && !(r.pipeline && r.pipeline.step < r.pipeline.total))).map(r=>r.id));
  function toggleBoard(id) {
    const next = new Set(board); next.has(id) ? next.delete(id) : next.add(id);
    setRuns(r=>r.map(x=>({...x, onDashboard: next.has(x.id)})));
    fetch(`/api/analyses/${analysisId}/ai-runs/dashboard`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[...next]})}).catch(()=>{});
  }
  // The left list asks for these: a new order after a drag, a new title after a double click.
  useEffect(()=>{
    const order = e => { const ids = e.detail?.ids; if (!Array.isArray(ids)) return;
      const before = runsRef.current.map(r=>r.id);
      if (ids.length !== before.length || ids.some(id=>!before.includes(id)) || ids.every((id,i)=>id === before[i])) return;
      placeRef.current(ids); pushUndo('셀 순서 바꾸기', async()=>placeRef.current(before)); };
    const name = (id, title) => { setRuns(list=>list.map(r=>r.id === id ? {...r, title} : r));
      return fetch(`/api/analyses/${analysisId}/ai-runs/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})}).catch(()=>{}); };
    const rename = e => { const {id, title} = e.detail ?? {}; const text = String(title ?? '').trim(); if (!id || !text) return;
      const before = runsRef.current.find(r=>r.id === id)?.title;
      name(id, text); if (before && before !== text) pushUndo('셀 이름 바꾸기', async()=>name(id, before)); };
    window.addEventListener('madbi:order-cells', order); window.addEventListener('madbi:rename-cell', rename);
    return ()=>{ window.removeEventListener('madbi:order-cells', order); window.removeEventListener('madbi:rename-cell', rename); };
  },[analysisId]);
  // Put the cells in this order (ids), on screen and on disk.
  function place(ids) {
    setRuns(list=>{ const by = new Map(list.map(r=>[r.id, r])); const next = ids.map(id=>by.get(id)).filter(Boolean); return next.length === list.length ? next : list; });
    return fetch(`/api/analyses/${analysisId}/ai-runs/order`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})}).catch(()=>{});
  }
  const placeRef = useRef(null); placeRef.current = place;
  function move(index, step) {
    const before = runs.map(r=>r.id), ids = [...before]; const [item] = ids.splice(index, 1); ids.splice(index + step, 0, item);
    place(ids); pushUndo('셀 순서 바꾸기', async()=>placeRef.current(before));
  }
  // window.confirm does not open in the Mac app's web view, so deletion is
  // immediate but undoable (the cell moves to trash/ on disk).
  const [undo,setUndo] = useState(null);
  async function remove(run) {
    const res = await fetch(`/api/analyses/${analysisId}/ai-runs/${run.id}`,{method:'DELETE'}).catch(()=>null);
    if (!res?.ok) { setError('셀을 지우지 못했습니다.'); return; }
    setRuns(r=>r.filter(x=>x.id !== run.id));
    setUndo({run, at:Date.now()});
    pushUndo(`‘${String(run.title ?? '').slice(0, 30)}’ 셀 삭제`, async()=>{ setUndo(now=>now?.run.id === run.id ? null : now); await bringBack(run); }, 'delete:' + run.id);
  }
  async function bringBack(target) {
    await json(`/api/analyses/${analysisId}/ai-runs/${target.id}/restore`,{method:'POST'}); setRuns(await json(`/api/analyses/${analysisId}/ai-runs`));
  }
  async function restore() {
    const target = undo?.run; setUndo(null);
    if (!target) return;
    dropUndo('delete:' + target.id);   // the bar and ⌘Z take back the same deletion once
    try { await bringBack(target); }
    catch (e) { setError(e.message); }
  }
  useEffect(()=>{ if (!undo) return; const t = setTimeout(()=>setUndo(null), 20000); return ()=>clearTimeout(t); },[undo]);
  // The left list's × asks for the same deletion as the cell's own ✕ (undoable for a while).
  const removeRef = useRef(null); removeRef.current = remove;
  const runsRef = useRef(runs); runsRef.current = runs;
  useEffect(()=>{ const gone = e => { const run = runsRef.current.find(r=>r.id === e.detail?.id); if (run) removeRef.current(run); };
    window.addEventListener('madbi:delete-cell', gone); return ()=>window.removeEventListener('madbi:delete-cell', gone); },[]);
  // ⌘S saves the notebook as a version (cells are kept on disk as they are made; a version is a point to come back to).
  // ⌘Z takes back the last change made on this screen: a deleted cell, a new name or order, a chart or colour change.
  const [toastText,setToastText] = useState('');
  useEffect(()=>{ let t; const show = e => { setToastText(e.detail?.text ?? ''); clearTimeout(t); t = setTimeout(()=>setToastText(''), 3600); };
    window.addEventListener('madbi:toast', show); return ()=>{ window.removeEventListener('madbi:toast', show); clearTimeout(t); }; },[]);
  const sig = useMemo(()=>signature(runs),[runs]);
  const [saved,setSaved] = useState(null);   // {id, sig}: the notebook as it was last saved (or first opened)
  useEffect(()=>{ clearUndo(); },[analysisId]);
  useEffect(()=>{ if (!loaded || saved?.id === analysisId) return;
    const kept = savedSignature(analysisId); if (kept === null) rememberSaved(analysisId, sig);
    setSaved({id:analysisId, sig:kept ?? sig}); },[loaded, analysisId, sig, saved]);
  // The source table belongs to the notebook: the other tabs show only their own content.
  useEffect(()=>{ document.body.classList.toggle('not-notebook', view !== 'notebook'); return ()=>document.body.classList.remove('not-notebook'); },[view]);
  const dirty = loaded && saved?.id === analysisId && saved.sig !== sig;
  const saving = useRef(false);
  async function saveNow() {
    if (saving.current) return false;
    saving.current = true;
    try {
      const stamp = new Date().toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      const made = await json(`/api/analyses/${analysisId}/snapshots`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create', name:'저장 · ' + stamp})});
      const now = signature(runsRef.current); rememberSaved(analysisId, now); setSaved({id:analysisId, sig:now});
      toast(`저장했습니다 · 버전 ‘${made.name}’ · 셀 ${made.cells}개`); return true;
    } catch (e) { toast(e.message || '저장하지 못했습니다'); return false; }
    finally { saving.current = false; }
  }
  const saveRef = useRef(null); saveRef.current = saveNow;
  useEffect(()=>{ work.analysisId = analysisId; work.dirty = dirty; work.save = ()=>saveRef.current(); },[analysisId, dirty]);
  useEffect(()=>()=>{ work.analysisId = null; work.dirty = false; work.save = null; },[]);
  useEffect(()=>{ const key = e => { if (!e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.code === 'KeyS' && !e.shiftKey) { e.preventDefault(); saveRef.current(); return; }
      // In a text box ⌘Z stays the box's own undo.
      if (e.code === 'KeyZ' && !e.shiftKey) { const t = e.target; if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return; e.preventDefault(); undoLast(); } };
    window.addEventListener('keydown', key); return ()=>window.removeEventListener('keydown', key); },[]);
  // The session the next request would continue, and how full it is.
  const session = runs.filter(r=>r.agent === agent && r.session).at(-1);
  const level = contextLevel(session?.context);

  const tabs = <div className="view-switch" role="tablist">
    {[['notebook','노트북'],['dashboard',`대시보드 (${board.size})`],['report','보고서'],...(family?.rounds.length>1 ? [['compare','지난 회차와 비교']] : []),['evals','평가']].map(([id,label])=>
      <button type="button" role="tab" key={id} aria-selected={view === id} onClick={()=>setView(id)}>{label}</button>)}
    {view === 'notebook' && <details className="export-menu view-menu"><summary>보기 <Icon name="chevron-down" size={14}/></summary><div className="export-menu-list"><button type="button" className="link small-link notebook-export" onClick={()=>{ const next = !allFolded; setAllFolded(next);
      window.dispatchEvent(new CustomEvent('madbi:fold-all',{detail:{folded:next}})); }}>{allFolded ? '모든 셀 펼치기' : '모든 셀 접기'}</button>
      <HideSwitches/></div></details>}
    <button type="button" className={'link small-link save-now' + (dirty ? ' is-dirty' : '')} onClick={saveNow}
      title={(dirty ? '저장하지 않은 변경이 있습니다 · ' : '') + '지금 상태를 버전으로 저장 (⌘S) · 셀과 결과는 저장하지 않아도 이 Mac에 보관됩니다 · ⌘Z: 방금 한 작업 되돌리기'}>{dirty ? '저장 ⌘S' : '저장됨'}</button>
    <Snapshots analysisId={analysisId}/>
    <details className="export-menu"><summary>내보내기 <Icon name="chevron-down" size={14}/></summary><div className="export-menu-list">
      {view === 'notebook' ? <><NotebookHtml analysisId={analysisId} title={sourceName ? sourceName + ' 분석 노트북' : '분석 노트북'}/>
          <NotebookHtml hideCode analysisId={analysisId} title={sourceName ? sourceName + ' 분석 노트북' : '분석 노트북'}/>
          <PdfExport kind="notebook" label="노트북 PDF (코드 숨김)" className="link small-link notebook-export" build={()=>notebookPage(sourceName ? sourceName + ' 분석 노트북' : '분석 노트북', {hideCode:true})}/></>
        : <small>노트북 HTML·PDF는 ‘노트북’ 탭에서 만들 수 있습니다</small>}
      <a className="small-link" download="madbi-notebook.py" href={`/api/analyses/${analysisId}/exports/notebook.py`}
        title="모든 셀을 순서대로 원본 CSV에서 다시 계산하는 Python 스크립트(duckdb·pandas)">전체 재현 스크립트 .py</a>
      <a className="small-link" download="madbi-notebook.ipynb" href={`/api/analyses/${analysisId}/exports/notebook.ipynb`}
        title="Jupyter·VS Code에서 여는 노트북 파일: 셀마다 제목·질문·해석, 다시 계산하는 코드, 저장된 결과">Jupyter 노트북 .ipynb</a></div></details></div>;
  const openRoundSettings = () => setRoundSettings({});
  function metricFromCell(cellId) {
    const controller = new AbortController();
    const draft = postComparison(analysisId, {action:'draft',cellId,agent,model:prefs[agent]?.model,effort:prefs[agent]?.effort},controller.signal)
      .catch(e=>({error:e.message || '지표 초안을 받지 못했습니다.'}));
    setRoundSettings({draft,controller,agentName:AGENT_NAMES[agent]});
  }
  const rounds = <><RoundRefresh analysisId={analysisId} view={view} onFamily={setFamily} onSettings={openRoundSettings}/>
    {roundSettings && <RoundSettings analysisId={analysisId} request={roundSettings} onSaved={()=>setCompareVersion(n=>n+1)}
      onClose={()=>{roundSettings.controller?.abort();setRoundSettings(null);}}/>}</>;
  const roundsElsewhere = (family?.rounds.length ?? 0) > 1 ? rounds : <div hidden>{rounds}</div>;   // it also loads the round list
  if (view === 'compare') return <section className="ai-analysis" aria-label="지난 회차와 비교">{rounds}{tabs}
    <RoundComparison key={analysisId+':'+compareVersion} analysisId={analysisId} family={family} onSettings={openRoundSettings} open={compareOpen}/>
  </section>;
  if (view === 'evals') return <section className="ai-analysis" aria-label="평가">{roundsElsewhere}{tabs}
    <EvalSuite analysisId={analysisId} agent={agent} prefs={prefs}/>
  </section>;
  if (view === 'report') return <section className="ai-analysis" aria-label="보고서">{roundsElsewhere}{tabs}
    <Report analysisId={analysisId} agent={agent} setting={prefs[agent] ?? {}} sourceName={sourceName} onOpenWiki={onOpenWiki} prefs={prefs}/>
  </section>;
  if (view === 'dashboard') return <section className="ai-analysis" aria-label="대시보드">
    {roundsElsewhere}{tabs}
    <Dashboard runs={runs.filter(r=>board.has(r.id))} title={sourceName ? sourceName + ' 대시보드' : '대시보드'} analysisId={analysisId}
      family={family} onRecomputed={setRuns}/>
  </section>;

  return <section className="ai-analysis" aria-label="자연어 분석">
    <SetupBox auto={(family?.rounds.length ?? 0) > 1 || tables.list.length > 0 || runs.some(r=>r.usesParams)}>
      {rounds}
      <Params analysisId={analysisId} onRecomputed={setRuns}/>
      <Tables tables={tables}/>
    </SetupBox>
    <SourceFilters compact analysisId={analysisId} onRecomputed={setRuns}/>
    <DataHealth analysisId={analysisId}/>
    {toastText && <div className="work-toast" role="status">{toastText}</div>}
    {undo && <div className="undo-bar" role="status">‘{undo.run.title}’ 셀을 지웠습니다.
      <button type="button" className="small" onClick={restore}>되돌리기</button>
      <button type="button" className="link" aria-label="알림 닫기" onClick={()=>setUndo(null)}>닫기</button></div>}
    {(runs.length > 0 || family?.rounds.length > 1) && tabs}
    {pipeWindow && <DataPipeline analysisId={analysisId} onMade={run=>window.dispatchEvent(new CustomEvent('madbi:specialist-run',{detail:{run}}))} runs={runs} source={{name:sourceName || '원본 표', rows:runs.find(r=>r.rows != null)?.rows ?? null, columns:columns.length}}
      extras={(tables?.list ?? []).map(t=>({alias:t.alias, name:tables.nameOf(t.analysisId)}))} onClose={()=>setPipeWindow(false)}
      onOpen={id=>window.dispatchEvent(new CustomEvent('madbi:reveal-cell',{detail:{id}}))}/>}
    {!tutor && loaded && runs.length === 0 && !progress && <StarterCard examples={examples} onPick={toChat} onExplore={exploreAll}/>}
    {runs.map((run,i)=>run.kind === 'note' ? <NoteCard key={run.id} run={run} number={i+1} analysisId={analysisId} onUpdate={update}
      first={i === 0} last={i === runs.length - 1} onMove={step=>move(i, step)} onDelete={()=>remove(run)}/> : <Fragment key={run.id}>
      {run.pipeline && runs.findIndex(r=>r.pipeline?.id === run.pipeline.id) === i && (()=>{
        const steps = runs.filter(r=>r.pipeline?.id === run.pipeline.id).sort((x,y)=>x.pipeline.step - y.pipeline.step);
        // Step 1 starts from the cell it read (a cell the user chose, or the cleaning cell), else from the source.
        const read = steps[0].pipeline.step === 1 ? Object.values(steps[0].cellRefs ?? {}) : [];
        const from = read.length === 1 ? runs.findIndex(r=>r.id === read[0]) + 1 : 0, cell = from ? runs[from - 1] : null;
        return <PipelineFlow steps={steps} numbers={Object.fromEntries(runs.map((r,k)=>[r.id, k + 1]))} sourceName={sourceName} sourceRows={steps[0].rows}
          start={cell ? {number:from, title:cell.title, rows:cell.clean?.after ?? (cell.result ? (cell.result.truncated && cell.result.total ? cell.result.total : cell.result.rows.length) : null)} : null}
          onOpen={id=>window.dispatchEvent(new CustomEvent('madbi:reveal-cell',{detail:{id}}))}/>; })()}
      <RunCard run={run} number={i+1} columns={columns} analysisId={analysisId} onUpdate={update} onOpenWiki={onOpenWiki}
      first={i === 0} last={i === runs.length - 1} onMove={step=>move(i, step)} onDelete={()=>remove(run)} setting={prefs[run.agent]} origin={originOf(run, runs)}
      onMetric={metricFromCell} onBoard={board.has(run.id)} onToggleBoard={()=>toggleBoard(run.id)}
      onSuggest={progress ? null : toChat} selected={selected === run.id} onSelect={id=>setSelected(s=>s === id ? s : id)}/></Fragment>)}
    {progress && <div className="run-card is-running">
      <p className="run-caption">셀 {String(runs.length+1).padStart(2,'0')} · {progress.explore ? '자동 탐색' : (progress.question ?? question)}</p>
      <h2>{progress.plan?.title ?? (progress.explore ? '자동 탐색 중…' : '분석 중…')}</h2>
      <p className="typing">{progress.status}</p>
      <p><small>다른 화면에 다녀와도 계속 진행됩니다.</small></p>
      {progress.questions && <ol className="explore-list">{progress.questions.map(q=><li key={q}>{q}</li>)}</ol>}
      {progress.plan?.steps?.map((s,i)=><p key={i}><small>{i+1}. {s.language === 'sql' ? 'SQL' : 'Python'} · {s.purpose}</small></p>)}
      {progress.plan?.specialist && <p><small>전문 에이전트 {{...patternNames,timestral:'Timestral 예측', anomaly:'이상치 탐지', stattest:'통계 검정', correlation:'상관 분석', contribution:'기여도 분해'}[progress.plan.specialist.name] ?? ''} 사용 계획 포함 (실행은 승인 후)</small></p>}
    </div>}
    {interrupted && !progress && <div className="undo-bar interrupted-bar" role="status">
      <span>앱이 꺼져 중단된 {interrupted.kind === 'explore' ? '자동 탐색' : <>분석: “{interrupted.question.slice(0, 80)}”</>}</span>
      <button type="button" className="small primary-ghost" onClick={()=>{ const it = interrupted; setInterrupted(null);
        if (AGENT_NAMES[it.agent]) setAgent(it.agent);
        const who = AGENT_NAMES[it.agent] ? it.agent : agent, saved = AGENT_NAMES[it.agent] ? it.request : undefined;   // another agent: its own current settings
        if (it.kind === 'converse') { fetch(`/api/analyses/${analysisId}/ai-runs/active`,{method:'DELETE'}).catch(()=>{}); return toChat(it.question); }
        if (it.kind === 'explore') exploreAll(who, saved); else { setQuestion(it.question); run(it.question, who, saved); } }}>다시 실행</button>
      <button type="button" className="small" onClick={dropInterrupted}>지우기</button>
    </div>}
    {tutor && turns?.length > 0 && <section className="run-card" aria-label="튜터 학습 기록">
      <h3>학습 목표</h3><p>{turns[0].question}</p>
      {turns.length > 1 && <details><summary>이전 대화 {turns.length - 1}개</summary>
        {turns.slice(0,-1).map((t,i)=><div key={i}><strong>{t.question}</strong><Markdown text={t.answer}/></div>)}</details>}
      <h4>{turns.at(-1).question}</h4><small>{AGENT_NAMES[turns.at(-1).agent]} 튜터</small>
      <Markdown text={turns.at(-1).answer}/>
    </section>}
    <form className={'ai-composer' + (tutor ? '' : ' is-workbench') + (tutor || manual || progress || runs.some(r=>r.id === selected && r.kind !== 'note') ? '' : ' is-resting')} onSubmit={submit} ref={end}
      // Opens when clicked or focused, not on hover: growing under a passing pointer put other buttons where the click was aimed.
      onMouseLeave={e=>{ if (!e.currentTarget.contains(document.activeElement)) setComposerOpen(false); }}
      onFocus={()=>setComposerOpen(true)} onBlur={e=>{ if (!e.currentTarget.matches(':hover')) setComposerOpen(false); }}>
      {!tutor && (()=>{ const i = runs.findIndex(r=>r.id === selected); return i >= 0 && runs[i].kind !== 'note' &&
        <WorkbenchEdit run={runs[i]} number={i + 1} analysisId={analysisId} setting={prefs[runs[i].agent] ?? {}} onUpdate={update} onClear={()=>setSelected(null)}/>; })()}
      {tutor && <textarea value={learningInput} rows={2} maxLength={2000} disabled={Boolean(progress) || tutorBusy}
        placeholder="학습 목표나 직접 시도한 내용을 적어 주세요"
        onChange={e=>setLearningInput(e.target.value)}
        onKeyDown={e=>{ if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e); }}/>}
      <div className="ai-composer-row">
        <span className="ai-agents" role="radiogroup" aria-label="분석할 에이전트">{Object.keys(AGENT_NAMES).map(id=>
          <button type="button" key={id} role="radio" aria-checked={agent === id} title={AGENT_NAMES[id]} disabled={Boolean(progress) || tutorBusy}
            onClick={()=>setAgent(id)}><AgentMark id={id} size={18}/></button>)}</span>
        {modelList.length > 0 && <select className="composer-model" aria-label="분석 모델" title={`${AGENT_NAMES[agent]} 모델 (대화 칸과 같은 설정)`} value={chosenModel?.[0] ?? ''} disabled={Boolean(progress) || tutorBusy}
          onChange={e=>{ const next = modelList.find(m=>m[0] === e.target.value);
            changeSetting(next ? {model:next[0], effort:next[2].includes(setting.effort) ? setting.effort : next[3]} : {model:'', effort:''}); }}>
          <option value="">기본 모델</option>{modelList.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>}
        {effortList.length > 0 && <select className="composer-model" aria-label="추론 강도" title="추론 강도" value={effortList.includes(setting.effort) ? setting.effort : chosenModel[3]} disabled={Boolean(progress) || tutorBusy}
          onChange={e=>changeSetting({effort:e.target.value})}>{effortList.map(v=><option key={v} value={v}>추론 {EFFORT_LABEL[v]}</option>)}</select>}
        <small className="composer-hint" title="코드 도우미·자동 탐색·튜터가 쓰는 에이전트입니다">{tutor ? `${AGENT_NAMES[agent]} · ⌘↵ 보내기` : selected ? '코드 작업대' : '코드 작업대 · 셀을 누르면 여기서 그 셀을 고칠 수 있어요'}</small>
        <label className="tutor-toggle"><input type="checkbox" checked={tutor} disabled={Boolean(progress) || tutorBusy}
          onChange={e=>{ setTutor(e.target.checked); setError(''); }}/> 튜터 모드</label>
        {!tutor && <>
        <button type="button" className="small" disabled={Boolean(progress) || tutorBusy} title="분석 사이에 메모 셀을 추가합니다"
          onClick={async()=>{ const note = await json(`/api/analyses/${analysisId}/ai-runs/note`,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({text:''})}).catch(()=>null); if (note) setRuns(r=>[...r, note]); }}>+ 메모</button>
        <button type="button" className="small" disabled={Boolean(progress) || tutorBusy} title={`에이전트가 이 표를 훑어볼 질문 ${exploreCount}개를 골라 셀 ${exploreCount}개로 실행합니다(개수는 설정에서 변경, 1~2분)`}
          onClick={exploreAll}><Icon name="compass"/> 자동 탐색</button></>}
        <button type="button" className="small" disabled={Boolean(progress) || tutorBusy} aria-expanded={Boolean(manual)} title="에이전트 없이 SQL·Python을 직접 써서 셀로 실행합니다"
          onClick={()=>setManual(m=>m ? null : {language:'sql', code:'SELECT *\nFROM data\nLIMIT 100', busy:false, error:''})}>+ 코드 셀</button>
        {progress ? <button type="button" onClick={()=>active.current?.cancel()}>중단</button>
          : tutor ? <button type="submit" className="primary" disabled={tutorBusy || !turns || !learningInput.trim()}>{tutorBusy ? '튜터 답변 중…' : '튜터에게 보내기'}</button>
          : <button type="button" className="small primary-ghost" title="말로 요청하면 에이전트가 코드·표·차트를 만듭니다" onClick={()=>window.dispatchEvent(new CustomEvent('madbi:open-chat'))}>말로 분석 →</button>}
      </div>
      {manual && <div className="manual-cell">
        <div className="manual-head"><b>직접 작성</b>
          <select value={manual.language} disabled={manual.busy} onChange={e=>setManual({...manual, language:e.target.value,
            code: e.target.value === 'python' && /^SELECT \*\nFROM data/.test(manual.code) ? 'result = df.describe().reset_index()' : manual.code})}>
            <option value="sql">SQL (DuckDB)</option><option value="python">Python (pandas)</option></select>
          <small>{manual.language === 'sql' ? '원본은 data, 앞 셀은 cell_01…, 추가 표는 t_이름, 파라미터는 {{이름}}' : '입력 df(원본), cells["cell_01"], params["이름"] → result에 표를 넣기'}</small></div>
        <textarea spellCheck={false} rows={Math.min(14, Math.max(4, manual.code.split('\n').length + 1))} value={manual.code} disabled={manual.busy}
          onChange={e=>setManual({...manual, code:e.target.value})}
          onKeyDown={e=>{ if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runManual(); } }}/>
        {manual.error && <p role="alert">{manual.error}</p>}
        <div className="manual-actions"><button type="button" className="primary" disabled={manual.busy || !manual.code.trim()} onClick={runManual}>{manual.busy ? '실행 중…' : '셀로 실행 (⌘↵)'}</button>
          <button type="button" onClick={()=>setManual(null)} disabled={manual.busy}>닫기</button>
          <small>실행은 에이전트를 부르지 않습니다. 쓰다가 막히면 아래에서 물어보세요.</small></div>
        <CodeHelp analysisId={analysisId} steps={[{language:manual.language, code:manual.code}]} agent={agent} setting={setting} allowLanguageChange
          onUseCode={b=>setManual(m=>m && {...m, language:b.language, code:b.code})}/>
      </div>}
      {!tutor && !progress && !manual && composerOpen && <p className="specialist-hints"><small>2층 전문 에이전트 · 누르면 대화 칸에 요청이 들어갑니다</small>
        {SPECIALIST_HINTS.map(h=><button type="button" key={h.label} className="chip" title={h.title} onClick={()=>toChat(h.question)}>{h.label}</button>)}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </section>;
}
