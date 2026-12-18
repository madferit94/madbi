'use client';

import {formatNumber, formatSpec, formatCell} from '../lib/number-format.mjs';
import {formatsOf} from './useNumberPrefs';
import PdfExport from './PdfExport';

import PatternChart, {patternNames} from './PatternChart';
import {useEffect, useRef, useState} from 'react';
import {ParamControl} from './ParamControls';
import SourceFilters from './SourceFilters';
import {statValue, delta as metricDelta, pairs} from './RoundComparison';
import {AnomalyChart, CorrelationGrid, ForecastChart, ResultChart, WaterfallChart} from './AnalysisChart';
import {formatContribution} from '../lib/contribution-format.mjs';
import {isExtendedChart} from '../lib/chart-config.mjs';
import {applyTableView} from '../lib/table-view.mjs';

// One screen of chosen analysis cells (like Hex's app view): title, chart or
// key numbers, and the first sentence of the agent's reading.
const firstSentence = text => { const t = String(text ?? '').replace(/\*\*/g, ''); const m = /^.*?[.!?。](\s|$)/.exec(t); return (m ? m[0] : t).slice(0, 220); };

const plain = v => formatNumber(v, 2);
// Change of one number against the same cell in the previous round.
function Change({now, before, round}) {
  if (typeof now !== 'number' || typeof before !== 'number') return null;
  const d = now - before;
  return <em className="dash-change" data-direction={d > 0 ? 'up' : d < 0 ? 'down' : 'same'}>
    {d === 0 ? '변동 없음' : (d > 0 ? '▲ ' : '▼ ') + plain(Math.abs(d)) + (before !== 0 ? ` (${d > 0 ? '+' : '−'}${plain(Math.abs(d / before) * 100)}%)` : '')}
    <span> · 회차 {round} {plain(before)}</span></em>;
}
const tint = t => t?.scale !== undefined ? {background:`color-mix(in srgb, var(--accent) ${Math.round(8 + t.scale * 34)}%, transparent)`} : undefined;
function Mini({result, previous, round, view}) {
  if (!result?.columns?.length) return null;
  // A cell with table tools shows the same table as in the notebook.
  const shown = view ? applyTableView(result, view) : null;
  if (shown) return <div className="grid dash-table"><table><thead><tr>{shown.columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
    <tbody>{shown.rows.slice(0,12).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j} className={shown.tones?.[i]?.[j]?.tone ? 'tone-' + shown.tones[i][j].tone : undefined} style={tint(shown.tones?.[i]?.[j])}>{typeof v === 'number' ? (shown.display?.[j] ? formatSpec(v, shown.display[j]) : plain(v)) : String(v ?? '')}</td>)}</tr>)}</tbody>
    {shown.totals && <tfoot><tr>{shown.totals.map((v,j)=><td key={j}>{v === null ? (j === 0 ? '합계' : '') : shown.display?.[j] ? formatSpec(v, shown.display[j]) : plain(v)}</td>)}</tr></tfoot>}</table>
    {shown.rows.length > 12 && <small>처음 12행 · 전체 {shown.rows.length}행</small>}</div>;
  // A one-row result is a number card. With a previous round it also shows the change.
  if (result.rows.length === 1 && result.columns.length <= 4) return <div className={'dash-kpis' + (result.columns.length === 1 ? ' is-single' : '')}>
    {result.columns.map((c,i)=>{
      const at = previous?.rows.length === 1 ? previous.columns.indexOf(c) : -1;
      return <div key={c}><small>{c}</small><b>{typeof result.rows[0][i] === 'number' ? plain(result.rows[0][i]) : String(result.rows[0][i] ?? '—')}</b>
        {at >= 0 && <Change now={result.rows[0][i]} before={previous.rows[0][at]} round={round}/>}</div>; })}
  </div>;
  return <div className="grid dash-table"><table><thead><tr>{result.columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
    <tbody>{result.rows.slice(0,8).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{typeof v === 'number' ? formatCell(v, result.columns[j], 2) : String(v ?? '')}</td>)}</tr>)}</tbody></table></div>;
}

// One self-contained HTML file: the dashboard markup, this page's styles and
// the current theme colours. Charts are already SVG, so nothing else is needed.
export function snapshot(element, title) {
  const css = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules].map(rule => rule.cssText); } catch { return []; } }).join('\n');
  const root = getComputedStyle(document.documentElement);
  const vars = ['--bg','--surface','--surface-2','--surface-3','--border','--border-strong','--text','--muted','--faint','--accent','--accent-line',
    '--accent-soft','--chart-ink','--chart-grid','--chart-muted','--ok','--warn','--danger','--heat',
    ...Array.from({length:8},(_,i)=>`--series-${i+1}`), ...Array.from({length:8},(_,i)=>`--slice-${i+1}`)].map(v => `${v}:${root.getPropertyValue(v)}`).join(';');
  const escape = t => t.replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
  const copy = element.cloneNode(true);
  copy.querySelectorAll('.chart-tip,.dash-export,.dash-live,.filter-editor').forEach(node=>node.remove());
  return `<!doctype html><html lang="ko" data-chart-palette="${document.documentElement.dataset.chartPalette ?? 'default'}"><head><meta charset="utf-8"><title>${escape(title)}</title><style>${css}</style>` +
    `<style>:root{${vars}} body{padding:28px;max-width:1200px;margin:0 auto} .dash-inputs-note{display:block!important} .chart-card,.analysis-chart *{animation:none!important}</style></head>` +
    `<body>${copy.outerHTML}<p style="color:var(--faint);font-size:12px">MadBI에서 ${new Date().toLocaleString('ko-KR')}에 내보냄</p></body></html>`;
}

const json = async (url, init) => { const r = await fetch(url,{cache:'no-store',...init}); const b = await r.json().catch(()=>null);
  if (!r.ok) throw Error(b?.error || '요청을 처리하지 못했습니다.'); return b; };

// The analysis parameters as input widgets. A settled change saves the value and
// re-runs every cell (no agent call), so the cards below follow the inputs.
function DashInputs({analysisId, onRecomputed, onValues, note}) {
  const [list,setList] = useState([]);
  const [state,setState] = useState({busy:false, message:''});
  const queued = useRef(null), running = useRef(false);
  useEffect(()=>{ json(`/api/analyses/${analysisId}/params`).then(p=>{ setList(p); onValues?.(p); }).catch(()=>{}); },[analysisId]);
  async function apply(next) {
    queued.current = next;
    if (running.current) return;           // the newest values run when the current pass ends
    running.current = true;
    try {
      while (queued.current) {
        const values = queued.current; queued.current = null;
        setState({busy:true, message:'다시 계산 중…'});
        try {
          const saved = await json(`/api/analyses/${analysisId}/params`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
          const r = await json(`/api/analyses/${analysisId}/ai-runs/recompute`,{method:'POST'});
          if (!queued.current) { setList(saved); onValues?.(saved); onRecomputed?.(r.runs); }
          const failed = r.summary.filter(x=>!x.ok).length;
          setState({busy:false, message:`${r.summary.length}개 셀 다시 계산함${failed ? ` · 실패 ${failed}개` : ''}`});
        } catch (failure) { setState({busy:false, message:failure.message}); }
      }
    } finally { running.current = false; }
  }
  if (!list.length) return null;
  const change = (i, value) => list.map((x,j)=>j === i ? {...x, value} : x);
  return <section className="dash-inputs" aria-label="입력">
    <div className="dash-live">{list.map((p,i)=><label key={p.name} className="dash-input"><span>{p.label || p.name}</span>
      <ParamControl p={p} onChange={value=>setList(change(i, value))} onCommit={value=>apply(change(i, value))}/></label>)}
      <small role="status">{state.message || '값을 바꾸면 아래 셀 결과 카드가 다시 계산됩니다.'}</small>
      {note && <small className="dash-input-note">{note}</small>}</div>
    <p className="dash-inputs-note">입력 · {list.map(p=>`${p.label || p.name} = ${p.value}`).join(' · ')}</p>
  </section>;
}

// Saved comparison metrics as number cards: this round's value and its change from the previous round.
function RoundCards({analysisId, family}) {
  const current = family?.current, parent = family?.rounds?.find(r=>r.id === current?.parentId);
  const [data,setData] = useState(null);
  useEffect(()=>{ setData(null); if (!parent) return;
    let live = true; json(`/api/analyses/${analysisId}/comparison?limit=12`).then(d=>{ if (live) setData(d); }).catch(()=>{});
    return ()=>{ live = false; }; },[analysisId, parent?.id]);
  if (!parent || !data?.metrics?.length) return null;
  const open = m => window.dispatchEvent(new CustomEvent('madbi:compare-open',{detail:{analysisId, metricId:m.metricId, label:m.label, kind:m.kind, group:m.group ?? {}}}));
  return <section className="dash-rounds" aria-label="지난 회차 대비">
    <h2>지난 회차 대비 <small>회차 {parent.number} → 회차 {current.number}</small></h2>
    {/* The round comparison always reads both whole source files: say so, filters and inputs do not apply here. */}
    <p className="dash-scope">두 회차의 원본 전체 기준 · 위 필터와 입력은 이 카드에 적용되지 않습니다.</p>
    <div className="dash-round-grid">{data.metrics.map(m=>{
      const d = Number(m.difference);
      return <button type="button" className="dash-round-card" key={m.metricId+'|'+JSON.stringify(m.group ?? {})} onClick={()=>open(m)}
        title="비교 화면에서 이 숫자에 영향을 준 행을 엽니다">
        <small>{m.label}{pairs(m.group) && ' · '+pairs(m.group)}</small>
        <b>{statValue(m.after, m.kind)}</b>
        <em className="dash-change" data-direction={m.difference == null || d === 0 ? 'same' : d > 0 ? 'up' : 'down'}>
          {m.difference == null || d === 0 ? '' : d > 0 ? '▲ ' : '▼ '}{metricDelta(m.difference, m.kind).replace(/^[+\-−]/,'')}
          <span> · 회차 {parent.number} {statValue(m.before, m.kind)}</span></em>
      </button>; })}</div>
    {data.metricTotal > data.metrics.length && <small>지표 {data.metricTotal}개 중 {data.metrics.length}개를 표시했습니다. 나머지는 ‘지난 회차와 비교’에 있습니다.</small>}
  </section>;
}

export default function Dashboard({runs, title, analysisId, family, onRecomputed}) {
  // Results of the previous round's cells, to show each number card's change.
  const parentRound = family?.rounds?.find(r=>r.id === family?.current?.parentId);
  const [before,setBefore] = useState(null);
  useEffect(()=>{ setBefore(null); if (!parentRound || !runs.some(r=>r.roundSource)) return;
    let live = true; json(`/api/analyses/${parentRound.id}/ai-runs`).then(b=>{ if (live) setBefore(new Map((Array.isArray(b) ? b : b.runs ?? []).map(r=>[r.id, r.result]))); }).catch(()=>{});
    return ()=>{ live = false; }; },[parentRound?.id, runs]);
  // A card that uses parameters is compared with the previous round only when both rounds used the same values.
  const [values,setValues] = useState(null);
  const [earlier,setEarlier] = useState(null);
  useEffect(()=>{ setEarlier(null); if (!parentRound) return;
    let live = true; json(`/api/analyses/${parentRound.id}/params`).then(p=>{ if (live) setEarlier(p); }).catch(()=>{});
    return ()=>{ live = false; }; },[parentRound?.id]);
  const valueKey = list => JSON.stringify((list ?? []).map(p=>[p.name, p.value]).sort());
  // The same goes for source filters: every cell is computed under them.
  const [filters,setFilters] = useState(null);
  const [earlierFilters,setEarlierFilters] = useState(null);
  useEffect(()=>{ setEarlierFilters(null); if (!parentRound) return;
    let live = true; json(`/api/analyses/${parentRound.id}/filters`).then(d=>{ if (live) setEarlierFilters(d.filters); }).catch(()=>{});
    return ()=>{ live = false; }; },[parentRound?.id]);
  const sameFilters = filters !== null && earlierFilters !== null && JSON.stringify(filters) === JSON.stringify(earlierFilters);
  const sameInputs = values !== null && earlier !== null && valueKey(values) === valueKey(earlier);
  const comparable = run => before && run.roundSource && sameFilters && (!run.usesParams || sameInputs);
  const hidden = parentRound && before && values !== null && earlier !== null && !sameInputs && runs.some(r=>r.roundSource && r.usesParams && r.result?.rows.length === 1);
  const board = useRef(null);
  // Free layout, kept on this Mac per analysis: the order of the cards (drag a title) and each card's width in
  // twelfths of the row and its height (drag the corner). Cards never seen before keep their usual size at the end.
  const layoutKey = 'madbi-dash-' + analysisId;
  const [layout,setLayout] = useState({order:[], size:{}});
  useEffect(()=>{ try { const saved = JSON.parse(localStorage.getItem(layoutKey) ?? 'null'); if (saved?.order && saved?.size) setLayout(saved); } catch {} },[layoutKey]);
  const keep = next => { setLayout(next); try { localStorage.setItem(layoutKey, JSON.stringify(next)); } catch {} };
  const placed = [...runs].sort((a, b) => { const i = layout.order.indexOf(a.id), j = layout.order.indexOf(b.id); return (i < 0 ? 1e6 + runs.indexOf(a) : i) - (j < 0 ? 1e6 + runs.indexOf(b) : j); });
  const [dragged,setDragged] = useState(null);
  const [target,setTarget] = useState(null);
  // The dragged card takes the place of the card it is dropped on (the others shift), whichever way it travelled.
  const dropOn = id => { if (!dragged || dragged === id) return; const ids = placed.map(r=>r.id), to = ids.indexOf(id); ids.splice(ids.indexOf(dragged), 1); ids.splice(to, 0, dragged); keep({...layout, order:ids}); };
  const grid = useRef(null);
  const [sizing,setSizing] = useState(null);
  function startResize(event, id, wide) {
    event.preventDefault(); event.stopPropagation();
    const card = event.currentTarget.parentElement, box = card.getBoundingClientRect(), row = grid.current.getBoundingClientRect().width;
    const from = {x:event.clientX, y:event.clientY, w:box.width, h:box.height};
    const at = e => ({w:Math.max(3, Math.min(12, Math.round((from.w + e.clientX - from.x) / row * 12))), h:Math.max(160, Math.round((from.h + e.clientY - from.y) / 10) * 10)});
    const move = e => setSizing({id, ...at(e)});
    const up = e => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setSizing(null);
      keep({...layout, size:{...layout.size, [id]:at(e)}}); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  const [file,setFile] = useState(null);
  const [error,setError] = useState('');
  async function prepare() {
    setError(''); setFile(null);
    try {
      const response = await fetch(`/api/analyses/${analysisId}/exports`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({html:snapshot(board.current, title)})});
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      setFile(body.name);
    } catch (failure) { setError(failure.message || '내보내지 못했습니다.'); }
  }
  if (!runs.length) return <p className="dash-empty"><small>대시보드에 넣을 셀이 없습니다. 노트북에서 셀의 ‘대시보드’ 체크를 켜세요.</small></p>;
  return <div className="dashboard" ref={board}>
    <div className="dash-export">
      <PdfExport kind="dashboard"/>
      <button type="button" className="small" onClick={prepare}>HTML로 내보내기</button>
      {file && <a className="small-link" download={'madbi-' + file} href={`/api/analyses/${analysisId}/exports/${file}`}>준비됨 · 눌러서 저장 (madbi-{file})</a>}
      {error && <small role="alert">{error}</small>}
      {(layout.order.length > 0 || Object.keys(layout.size).length > 0) && <button type="button" className="link small-link" onClick={()=>keep({order:[], size:{}})}>기본 배치로</button>}
    </div>
    <h1>{title}</h1>
    <p className="dash-layout-hint"><small>카드 제목을 끌면 자리를 옮기고, 오른쪽 아래 모서리를 끌면 크기가 바뀝니다.</small></p>
    <SourceFilters analysisId={analysisId} onRecomputed={onRecomputed} onFilters={setFilters}/>
    {parentRound && before && filters !== null && earlierFilters !== null && !sameFilters && <p className="dash-input-note" role="status">필터가 회차 {parentRound.number} 때와 달라, 셀 결과 카드에는 이전 회차 대비를 표시하지 않습니다.</p>}
    <DashInputs analysisId={analysisId} onRecomputed={onRecomputed} onValues={setValues}
      note={hidden ? `입력 값이 회차 ${parentRound.number} 때와 달라, 입력을 쓰는 셀 결과 카드에는 이전 회차 대비를 표시하지 않습니다.` : ''}/>
    <RoundCards analysisId={analysisId} family={family}/>
    <div className={'dash-grid is-free' + (placed.length <= 4 ? ' is-few' : '')} ref={grid}>{placed.map(run=>{
      const b = run.specialistResult?.backtest;
      const chart = run.chart?.type && run.chart.type !== 'none';
      const custom = run.specialistResult?.kind === 'custom' ? run.specialistResult : null;
      const wide = Boolean(run.specialistResult || (chart && run.result?.rows.length > 16));
      const size = sizing?.id === run.id ? sizing : layout.size[run.id];
      return <article key={run.id} className={'dash-card' + (run.custom || run.specialistResult ? ' is-specialist' : '') + (wide && !size ? ' is-wide' : '') + (size ? ' is-sized' : '') + (dragged === run.id ? ' is-dragging' : '') + (target === run.id && dragged && dragged !== run.id ? ' is-target' : '')}
          style={size ? {gridColumn:`span ${size.w}`, height:size.h} : undefined}
          onDragOver={e=>{ if (dragged) { e.preventDefault(); setTarget(run.id); } }} onDrop={e=>{ e.preventDefault(); dropOn(run.id); setDragged(null); setTarget(null); }}>
        <h2 className="dash-handle" draggable title="끌어서 자리 옮기기" onDragStart={e=>{ setDragged(run.id); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', run.id); } catch {} }}
          onDragEnd={()=>{ setDragged(null); setTarget(null); }}>{run.title}</h2>
        <span className="dash-resize" role="separator" aria-label={run.title + ' 카드 크기 조절'} title="끌어서 크기 조절" onPointerDown={e=>startResize(e, run.id, wide)}/>
        {custom && <div className={'dash-kpis is-custom' + (custom.simple ? ' is-simple' : '')}>{custom.stats.slice(0, custom.simple?.lead ?? 3).map((s,i)=><div key={i}><small>{s.label}</small><b className={String(s.value).length > 12 ? 'is-long' : undefined}>{s.value}</b>{s.note && <small>{s.note}</small>}</div>)}</div>}
        {custom?.simple && <p className="dash-check" data-ok={custom.validation?.passed === true ? 'yes' : custom.validation?.passed === false ? 'no' : 'unknown'}>{custom.simple.trust}</p>}
        {custom?.validation && !custom.simple && <p className="dash-check" data-ok={custom.validation.passed === true ? 'yes' : custom.validation.passed === false ? 'no' : 'unknown'}><b>{custom.validation.label.startsWith('검증 ') ? custom.validation.label : custom.validation.passed === true ? '검증 통과' : custom.validation.passed === false ? '검증 미달' : '검증'}</b> {custom.validation.label.startsWith('검증 ') ? '' : custom.validation.label + ': '}{custom.validation.value} <small>· 전체 결과는 노트북에서</small></p>}
        {b && <div className="dash-kpis"><div><small>Timestral 평균 오차</small><b>{b.mape}%</b></div>
          <div><small>구간 적중</small><b>{b.coverage}/{b.total}주</b></div><div><small>기준(지난주 값)</small><b>{b.naiveMape}%</b></div></div>}
        {run.specialistResult?.kind === 'anomaly' && <div className="dash-kpis"><div><small>이상치</small><b>{run.specialistResult.anomalies.length}개</b></div>
          <div><small>구간</small><b>{run.specialistResult.total}{run.specialistResult.grain === 'day' ? '일' : '주'}</b></div></div>}
        {run.specialistResult?.kind === 'stattest' && <div className="dash-kpis"><div><small>{run.specialistResult.test.name} p값</small><b>{run.specialistResult.test.p < 0.0001 ? '< 0.0001' : run.specialistResult.test.p.toFixed(4)}</b></div>
          <div><small>결론(α 0.05)</small><b>{run.specialistResult.significant ? '차이 있음' : '유의하지 않음'}</b></div></div>}
        {run.specialistResult?.kind === 'contribution' && <div className="dash-kpis"><div><small>전체 변화</small><b>{formatContribution(run.specialistResult.totalDelta, true)}</b></div>
          <div><small>가장 크게 움직인 곳</small><b>{run.specialistResult.items[0]?.name}</b></div></div>}
        {custom ? (custom.charts[0] ? <ResultChart result={{columns:custom.charts[0].columns, rows:custom.charts[0].rows}} chart={custom.charts[0].chart}/> : <Mini result={run.result}/>)
          : patternNames[run.specialistResult?.kind] ? <PatternChart result={run.specialistResult}/> : run.specialistResult?.kind === 'contribution' ? <WaterfallChart result={run.specialistResult}/>
          : run.specialistResult?.kind === 'correlation' ? <CorrelationGrid result={run.specialistResult}/>
          : run.specialistResult?.kind === 'stattest' ? <ResultChart result={{columns:[run.specialistResult.groupColumn, '평균'], rows:run.specialistResult.groups.map(g=>[g.group, g.mean])}} chart={{type:'bar', x:run.specialistResult.groupColumn, y:['평균']}}/>
          : run.specialistResult?.kind === 'anomaly' ? <AnomalyChart result={run.specialistResult}/> : run.specialistResult ? <ForecastChart result={run.specialistResult}/>
          : chart && run.result && (run.result.rows.length > 1 || isExtendedChart(run.chart.type) && run.result.rows.length === 1)
            ? <><ResultChart result={run.result} chart={run.chart} formats={formatsOf(run.tableView)}/>{run.tableView && <Mini result={run.result} view={run.tableView}/>}</>
            : <Mini result={run.result} previous={comparable(run) ? before.get(run.roundSource) : undefined} round={parentRound?.number} view={run.tableView}/>}
        {!run.result && !run.specialistResult && run.steps?.length > 0 && <p className="dash-note is-stale" role="status">
          <small>계산 실패</small> · {run.outputs?.find(o=>!o.ok)?.error ?? '결과가 없습니다. 노트북에서 셀을 확인하세요.'}</p>}
        {!custom?.simple && (run.specialistAnswer || run.answer) && <p className={'dash-note' + (!run.specialistAnswer && run.answerStale ? ' is-stale' : '')}>
          {!run.specialistAnswer && run.answerStale && <small title="코드 수정·파라미터 변경 전에 쓴 해석입니다. 수치는 위 결과를 따르세요.">이전 결과 기준 해석 · </small>}
          {firstSentence(run.specialistAnswer || run.answer)}</p>}
      </article>;
    })}</div>
  </div>;
}
