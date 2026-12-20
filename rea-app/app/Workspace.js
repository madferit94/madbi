'use client';

import Icon from './Icon';
import { useEffect, useRef, useState } from 'react';
import styles from './HomeBrand.module.css';
import { weeklyHorizon } from '../lib/local-forecast-plan.mjs';
import SourceColumnUnits from './SourceColumnUnits';
import TimeSeriesRequests from './TimeSeriesRequests';
import TextCells from './TextCells';
import { useRouter } from 'next/navigation';
import { pushUndo, work } from './work-state';
import { sources } from '../lib/sources';
import { checkForecastDraft, isForecastTarget } from '../lib/local-forecast-draft.mjs';

import { columnLabel } from './ColumnFrequency';
import DataGrid from './DataGrid';
import TableQuestion from './TableQuestion';
import {StartAnalysisCell,analysisDestination} from './StartAnalysisCell';
import { CentralForecastProvider } from './CentralForecast';
import ForecastPreparation from './ForecastPreparation';
import ChatProvider from './ChatProvider';
import AgentChat from './AgentChat';
import { OpenResultQuestion } from './OpenResultQuestion';
import GroupResultDraft, { useGroupResults } from './GroupResultDraft';
import SavedAnalyses from './SavedAnalyses';
import LocalCsvPreview from './LocalCsvPreview';
import WorkbookOpen from './WorkbookOpen';
import HelpPanel from './HelpPanel';
import SettingsPanel from './SettingsPanel';
import Link from 'next/link';
import mark from './madbi-mark.png';
import AiAnalysis, {useAttachedTables} from './AiAnalysis';
import WorkspaceSearch from './WorkspaceSearch';
import WikiView from './WikiView';
import EngineStatus from './EngineStatus';
import SampleData from './SampleData';
import HomeStart from './HomeStart';
import ColumnProfile from './ColumnProfile';

const cellKind = {text:'텍스트', sql:'SQL', python:'Python', chart:'차트', pivot:'조합표'};

// Large CSV: only the AI analysis computes on it; show the stored preview.
function LargeSource({source, analysisId}) {
  const mb = source.large.bytes / 1024 / 1024;
  // The real last rows (the stored preview only has the first ones).
  const [tail,setTail] = useState(null);
  useEffect(()=>{ if (!analysisId) return; fetch(`/api/analyses/${analysisId}/tail`,{cache:'no-store'}).then(r=>r.ok ? r.json() : null)
    .then(body=>setTail(body?.rows ?? [])).catch(()=>setTail([])); },[analysisId]);
  return <div className="large-source">
    <div className="analysis-toolbar"><h1>{source.name}</h1>
      <span>{source.large.rows.toLocaleString('ko-KR')}행 · {source.columns.length}열 · {mb.toFixed(mb < 10 ? 1 : 0)}MB</span></div>
    <p><small>분석은 전체 행으로 계산합니다. 아래는 처음과 끝 5행만 보여 줍니다.</small></p>
    <DataGrid source={source} tail={tail ?? []} total={source.large.rows}/>
  </div>;
}

// The analysis name in the header: the user's own name if they gave one, else the file name. Double click renames it.
function AnalysisName({id, fallback}) {
  const [title,setTitle] = useState('');
  const [draft,setDraft] = useState(null);
  useEffect(()=>{ fetch(`/api/analyses/${id}/title`,{cache:'no-store'}).then(r=>r.ok ? r.json() : null).then(b=>setTitle(b?.title ?? '')).catch(()=>{}); },[id]);
  const done = keep => { const text = (draft ?? '').replace(/\s+/g, ' ').trim().slice(0, 80); setDraft(null); if (!keep || text === (title || fallback)) return;
    const next = text === fallback ? '' : text, before = title;
    const put = value => { setTitle(value); return fetch(`/api/analyses/${id}/title`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:value})}).catch(()=>{}); };
    put(next); pushUndo('분석 이름 바꾸기', async()=>put(before)); };
  if (draft !== null) return <input className="crumb-rename" autoFocus aria-label="분석 이름" value={draft} maxLength={80} onChange={e=>setDraft(e.target.value)} onBlur={()=>done(true)}
    onKeyDown={e=>{ if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') done(false); }}/>;
  return <span className="crumb-name" title={(title ? '원본 파일: ' + fallback + ' · ' : '') + '두 번 눌러 이름 바꾸기 (비우면 파일 이름으로)'} onDoubleClick={()=>setDraft(title || fallback)}>{title || fallback}</span>;
}
function CellRail({source, cells, runs, onResize, tables}) {
  const [current,setCurrent] = useState(null);
  // Dragging a cell in this list reorders the notebook; a double click renames it.
  const [drag,setDrag] = useState(null);
  const [over,setOver] = useState(null);
  const [editing,setEditing] = useState(null);
  const drop = to => { if (drag === null || to === null || drag === to) return; const ids = runs.map(r=>r.id); const [moved] = ids.splice(drag, 1); ids.splice(to, 0, moved);
    window.dispatchEvent(new CustomEvent('madbi:order-cells',{detail:{ids}})); };
  const rename = (id, text, old) => { setEditing(null); const title = text.replace(/\s+/g, ' ').trim(); if (title && title !== old) window.dispatchEvent(new CustomEvent('madbi:rename-cell',{detail:{id, title}})); };
  return <nav className="side" aria-label="원본과 셀 목록">
    <h2>원본</h2>
    {!source ? <p className="empty">CSV를 올리거나 예시 데이터를 고르면 원본이 여기에 표시됩니다.</p> : <div className="source-card is-link" role="button" tabIndex={0} title="누르면 이 데이터의 파이프라인(원본에서 각 셀까지 어떻게 이어지는지)을 그림으로 봅니다"
      onClick={()=>window.dispatchEvent(new CustomEvent('madbi:open-pipeline'))} onKeyDown={e=>{ if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.dispatchEvent(new CustomEvent('madbi:open-pipeline')); } }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>
      <strong title={source.name}>{source.name}</strong>
      <span>{(source.large?.rows ?? source.rows.length).toLocaleString('ko-KR')}행 · 열 {source.columns.length}개 ({source.columns.slice(0,3).join(', ')}{source.columns.length>3 ? ' …' : ''})</span>
      <em>데이터 파이프라인 보기 ›</em>
    </div>}
    {source && tables.list.length > 0 && <ul className="rail-extras" aria-label="추가 표">{tables.list.map(t=><li key={t.alias} title={tables.nameOf(t.analysisId)}><code>{t.alias}</code><span>{tables.nameOf(t.analysisId)}</span>
      <button type="button" className="cell-remove extra-remove" aria-label={t.alias + ' 추가 표 빼기'} title="이 분석에서 추가 표 빼기 (원본 파일은 지우지 않음)"
        onClick={()=>tables.change('detach',{alias:t.alias})}>×</button></li>)}</ul>}
    <button type="button" className="rail-add" title={source ? 'CSV 파일을 이 분석에 추가 표로 붙입니다(화면에 끌어다 놓아도 됩니다)' : 'CSV 파일을 골라 새 분석을 시작합니다(화면에 끌어다 놓아도 됩니다)'}
      onClick={()=>window.dispatchEvent(new CustomEvent('madbi:add-data'))}>+ 데이터 추가</button>
    {runs?.length > 0 && <><h2>분석 셀</h2>
      <ol className="cell-list is-sortable">{runs.map((run,index)=><li key={run.id} draggable={editing !== run.id} className={(run.custom || run.specialistResult ? 'is-specialist ' : '') + (drag === index ? 'is-dragging ' : '') + (over === index && drag !== null && drag !== index ? 'is-over' : '')}
          onDragStart={e=>{ setDrag(index); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', run.id); } catch {} }}
          onDragOver={e=>{ if (drag !== null) { e.preventDefault(); setOver(index); } }} onDrop={e=>{ e.preventDefault(); drop(index); setDrag(null); setOver(null); }}
          onDragEnd={()=>{ setDrag(null); setOver(null); }}>
        {editing === run.id ? <input className="cell-rename" autoFocus aria-label="셀 제목" defaultValue={run.title} maxLength={120}
            onBlur={e=>rename(run.id, e.target.value, run.title)}
            onKeyDown={e=>{ if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setEditing(null); }}/> :
        <a href={'#ai-run-'+run.id} aria-current={current===run.id || undefined} title={run.question + ' · 끌어서 순서 바꾸기 · 두 번 눌러 이름 바꾸기'} draggable={false}
          onDoubleClick={e=>{ e.preventDefault(); setEditing(run.id); }}
          onClick={()=>{ setCurrent(run.id); window.dispatchEvent(new CustomEvent('madbi:select-cell',{detail:{id:run.id}})); }}><span>{String(index+1).padStart(2,'0')}</span><span>{run.kind === 'note' && <Icon name="pencil" size={13}/>}{run.kind === 'note' ? ' ' : ''}{run.title}</span></a>}
        {editing !== run.id && <button type="button" className="cell-remove" aria-label={'셀 ' + (index+1) + ' 지우기'} title="이 셀 지우기 (지운 뒤 되돌릴 수 있음)"
          onClick={()=>window.dispatchEvent(new CustomEvent('madbi:delete-cell',{detail:{id:run.id}}))}>×</button>}
      </li>)}</ol></>}
    {source && !source.large && <><h2>워크북 셀</h2>
    {cells === undefined ? <p className="empty">분석을 시작하면 셀 목록이 여기에 표시됩니다.</p>
      : !cells?.length ? <p className="empty">{cells === null ? '셀을 불러오는 중…' : '아직 셀이 없습니다.'}</p>
      : <ol className="cell-list">{cells.map((cell,index)=><li key={cell.id}>
          <a href={'#cell-block-'+cell.id} aria-current={current===cell.id || undefined}
            onClick={()=>setCurrent(cell.id)}><span>{String(index+1).padStart(2,'0')}</span><span>{cellKind[cell.kind] ?? cell.kind} 셀</span></a>
        </li>)}</ol>}</>}
    {onResize && <Splitter side="rail" onResize={onResize}/>}
  </nav>;
}

// Drag (or ←/→) to change a side panel's width; double-click restores the default.
function Splitter({side, onResize}) {
  function down(event) {
    event.preventDefault();
    const start = event.clientX;
    const panel = event.currentTarget.parentElement.getBoundingClientRect().width;
    const move = e => onResize(side === 'rail' ? panel + (e.clientX - start) : panel - (e.clientX - start));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      document.body.classList.remove('is-resizing'); onResize(undefined, true); };
    document.body.classList.add('is-resizing');
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  return <div className={'splitter splitter-' + side} role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={side === 'rail' ? '왼쪽 칸 너비 조절' : '대화 칸 너비 조절'} title="끌어서 너비 조절 · 두 번 눌러 기본값"
    onPointerDown={down} onDoubleClick={()=>onResize(null, true)}
    onKeyDown={event=>{
      const width = event.currentTarget.parentElement.getBoundingClientRect().width;
      const step = (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0) * (side === 'rail' ? 16 : -16);
      if (step) { event.preventDefault(); onResize(width + step, true); }
    }}/>;
}
const LIMITS = {rail:[170, 440], dock:[280, 760]};
function useLayout() {
  const [layout,setLayout] = useState({});
  const latest = useRef({});
  useEffect(()=>{ fetch('/api/layout',{cache:'no-store'}).then(r=>r.ok ? r.json() : {}).then(saved=>{
    latest.current = saved ?? {}; setLayout(latest.current); }).catch(()=>{}); },[]);
  function change(patch, persist) {
    const next = {...latest.current, ...patch};
    for (const key of Object.keys(LIMITS)) if (typeof next[key] === 'number')
      next[key] = Math.round(Math.min(LIMITS[key][1], Math.max(LIMITS[key][0], next[key])));
    for (const key of Object.keys(next)) if (next[key] === null) delete next[key];
    latest.current = next; setLayout(next);
    if (persist) fetch('/api/layout',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)}).catch(()=>{});
  }
  return [layout, change];
}

function ForecastDraft({ analysisId, source, version, cells, draft, setDraft }) {
  const [selection, setSelection] = useState({ time: '', value: '', horizon: String(weeklyHorizon), cellId: '' });
  const { input, reason } = checkForecastDraft({ analysisId, source, version, cells }, selection);
  function change(field, value) {
    setDraft(null);
    setSelection(previous => ({ ...previous, [field]: value }));
  }
  function columnSelect(field, label) {
    return <label>{label} <select value={selection[field]} onChange={e => change(field, e.target.value)}>
      <option value="">열 선택</option>
      {source.columns.map((name, index) => <option key={index} value={index}
        disabled={String(index) === selection[field === 'time' ? 'value' : 'time']}>{columnLabel(name, index)}</option>)}
    </select></label>;
  }
  return <fieldset><legend>예측 요청 초안</legend>
    {columnSelect('time', '시간 열')}{columnSelect('value', '값 열')}
    <p>예측 길이 · {weeklyHorizon}주 (현재 로컬 엔진 지원 길이)</p>
    <label>결과 셀 <select value={selection.cellId} onChange={e => change('cellId', e.target.value)}>
      <option value="">셀 선택</option>
      {cells?.map((cell, index) => isForecastTarget(cell) &&
        <option key={cell.id} value={cell.id}>{index + 1}번 셀 · {cell.kind}</option>)}
    </select></label>
    {reason && <p role="status">{reason}</p>}
    <button type="button" disabled={!input || Boolean(draft)} onClick={() => {
      if (input) setDraft({ ...input, id: crypto.randomUUID() });
    }}>이 화면에 초안 만들기</button>
    {draft && input && <p role="status">미전송 초안 {draft.id} · 분석 {draft.analysis_id} · 원본 {draft.source_id} ·
      입력 버전 {draft.input_version} · 시간 열 {columnLabel(draft.time_column.name, draft.time_column.index)} ·
      값 열 {columnLabel(draft.value_column.name, draft.value_column.index)} · 예측 길이 {draft.horizon} · 결과 셀 {draft.result_cell_id}</p>}
  </fieldset>;
}

function Analysis({ onCells, sqlResults, comparison, currentResult, closeComparison, source, record, displayedVersion, registerGroupResult, onPythonSelection }) {
  const [cells, setCells] = useState(null);
  const [column, setColumn] = useState('');
  const [draft, setDraft] = useState(null);
  const [timeSeriesRequested, setTimeSeriesRequested] = useState(false);
  useEffect(() => onCells?.(cells), [cells, onCells]);
  return <CentralForecastProvider><div className="analysis-toolbar">
    <h1>{source.name}</h1><span>{source.rows.length}행 · {source.columns.length}열</span>
    <label>표시할 열 <select value={column} onChange={e => setColumn(e.target.value)}>
      <option value="">모든 열</option>{[...new Set(source.columns)].map(name => <option key={name}>{name}</option>)}
    </select></label></div>
    <ColumnProfile key={record.id} analysisId={record.id}/>
    <DataGrid source={source} column={column}/>
    <details className="analysis-options"><summary>원본 정보 · 열 단위 · 시계열 분석</summary>
    <p>원본 ID <code>{source.id}</code> · 분석 ID <code>{record.id}</code></p>
    {displayedVersion && <SourceColumnUnits key={JSON.stringify([record.id, source.id, displayedVersion])}
      analysisId={record.id} source={source} version={displayedVersion}/>}
    <section aria-label="시계열 전문 분석">
      <details>
        <summary>시계열 입력 범위 미리보기</summary>
        <p>현재 열린 표를 가리키는 식별정보입니다. 이 화면을 열어도 전송에 동의하거나 전문 분석·예측을 실행하지 않습니다.</p>
        <dl>
          <dt>분석 ID</dt><dd><code>{record.id}</code></dd>
          <dt>원본 ID</dt><dd><code>{source.id}</code></dd>
          <dt>현재 원본 버전</dt><dd><code style={{ overflowWrap: 'anywhere' }}>{displayedVersion ?? '미상'}</code></dd>
        </dl>
        {displayedVersion
          ? <ForecastDraft key={JSON.stringify([record.id, source.id, displayedVersion])}
              analysisId={record.id} source={source} version={displayedVersion} cells={cells} draft={draft} setDraft={setDraft}/>
          : <p>원본 버전을 확인할 수 없어 예측 요청 초안을 만들 수 없습니다.</p>}
      </details>
      <button type="button" onClick={() => setTimeSeriesRequested(true)}>시계열 전문 기능 안내</button>
      <div role="status">{timeSeriesRequested && <>
        <p>시계열 예측은 위 분석 입력줄에 ‘Timestral로 다음 4주 예측’처럼 요청하면 전문 에이전트 Timestral(이 Mac 로컬)이 이어받습니다. 실행 전에 열·모드를 확인하고 승인합니다.</p>
        <p>이 안내를 열어도 요청은 전송되지 않습니다.</p>
      </>}</div>
      <TimeSeriesRequests draft={cells?.some(cell => isForecastTarget(cell) && cell.id === draft?.result_cell_id) ? draft : null} sourceId={source.id} displayedVersion={displayedVersion} analysisId={record.id}/>
    </section></details>
    {comparison && !cells?.some(cell => cell.id === comparison.attachment.cellId && cell.kind === comparison.attachment.kind) &&
      <p role="status">현재 노트북에서 원 셀을 확인할 수 없습니다.</p>}
    <TextCells registeredSqlResults={sqlResults} comparison={comparison} currentResult={currentResult} closeComparison={closeComparison} onPythonSelection={onPythonSelection} registerGroupResult={registerGroupResult} cells={cells} setCells={setCells} displayedVersion={displayedVersion} key={source.id}
      source={source} csvSource={source.id.startsWith('csv-')} analysisId={record.id}/></CentralForecastProvider>;
}

export default function Workspace({ initialSource = sources[0], record = null, displayedVersion = null, accountOwner }) {
  const router = useRouter();
  // Leaving an analysis with changes made since the last save asks first (the work itself is already kept on disk).
  const [leaving,setLeaving] = useState(false);
  const guardLeave = event => { if (record && work.dirty && work.save) { event.preventDefault(); setLeaving(true); } };
  const groupResults = useGroupResults();
  const panel = useRef(null);
  const [questionCandidate, setQuestionCandidate] = useState(null);
  const [help, setHelp] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const chatEntry = useRef(null);
  const restoreEntryFocus = useRef(false);
  const focusExpandedDock = useRef(false);
  const [narrow,setNarrow] = useState(false);
  const [drawer,setDrawer] = useState(false);
  const [dockCollapsed,setDockCollapsed] = useState(false);
  const [reviewing,setReviewing] = useState(false);
  const [railCells,setRailCells] = useState(null);
  const [railRuns,setRailRuns] = useState([]);
  const tables = useAttachedTables(record?.id);
  const [wiki,setWiki] = useState(null);   // null = analysis view; {slug} = wiki view (slug optional)
  const [layout,setLayoutValue] = useLayout();
  const resize = side => (width, persist) => setLayoutValue(width === undefined ? {} : {[side]: width}, persist);
  useEffect(()=>{
    const media = window.matchMedia?.('(max-width: 700px)');
    if (!media) return;
    const update = ()=>{setNarrow(media.matches); if (!media.matches) setDrawer(false);};
    update();
    media.addEventListener('change',update);
    return ()=>media.removeEventListener('change',update);
  },[]);
  useEffect(()=>{
    if (narrow && drawer && !panel.current?.contains(document.activeElement)) panel.current?.focus({preventScroll:true});
    else if (!dockCollapsed && focusExpandedDock.current) {
      focusExpandedDock.current = false;
      if (!panel.current?.contains(document.activeElement)) panel.current?.focus({preventScroll:true});
    } else if (restoreEntryFocus.current) {
      restoreEntryFocus.current = false;
      chatEntry.current?.focus({preventScroll:true});
    }
  },[narrow,drawer,dockCollapsed]);
  function closeChat() {
    restoreEntryFocus.current = true;
    if (narrow) setDrawer(false);
    else setDockCollapsed(true);
  }
  const modal = narrow && drawer;
  const [selectedPythonResult, setSelectedPythonResult] = useState(null);
  const pythonResult = record && selectedPythonResult?.resultKind === 'trusted-python-column-summary' &&
    selectedPythonResult.analysisId === record.id && selectedPythonResult.sourceId === initialSource.id &&
    selectedPythonResult.inputVersion === displayedVersion ? selectedPythonResult : null;
  const sqlResults = groupResults.results.filter(item => item.analysisId === record?.id &&
    item.sourceId === initialSource.id && item.inputVersion === displayedVersion);
  const [openedReview, setOpenedReview] = useState(null);
  const reviewScope = JSON.stringify([record?.id, accountOwner?.authentication?.providerId,
    accountOwner?.authentication?.sessionId, accountOwner?.authentication?.status, accountOwner?.authentication?.source]);
  if (openedReview && openedReview.scope !== reviewScope) setOpenedReview(null);
  const comparison = openedReview?.scope === reviewScope ? openedReview : null;
  const reviewAttachment = comparison?.attachment;
  const currentResult = reviewAttachment && (reviewAttachment.kind === 'sql' ? groupResults.results : [pythonResult])
    .find(item => item && item.analysisId === record?.id && item.cellId === reviewAttachment.cellId &&
      item.sourceId === initialSource.id && item.inputVersion === displayedVersion);
  const [preview, setPreview] = useState(initialSource);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const requestId = useRef(null);
  const firstCellIds = useRef({});

  function showPreview(source) {
    if (busy.current) return;
    requestId.current = null;
    firstCellIds.current = {};
    if (record) {
      router.push("/?source=" + encodeURIComponent(source.id));
      return;
    }
    setPreview(source);
    setError('');
  }

  async function start(kind) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      requestId.current ??= crypto.randomUUID();
      const res = await fetch('/api/analyses', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId.current, source_id: preview.id }),
      });
      if (!res.ok) throw new Error();
      const created = await res.json();
      if (created.id !== requestId.current || created.source_id !== preview.id) throw Error();
      router.push(await analysisDestination(created.id,kind,firstCellIds.current));
      return;
    } catch (cause) {
      setError(cause.message || '분석을 열지 못했습니다. 다시 시도해 주세요.');

      busy.current = false;
      setPending(false);
    }
  }

  function openChat() {
    setReviewing(false);
    if (window.matchMedia('(max-width: 700px)').matches) setDrawer(true);
    else {
      focusExpandedDock.current = dockCollapsed;
      setDockCollapsed(false);
      if (!dockCollapsed) panel.current?.focus({preventScroll:true});
    }
  }
  useEffect(()=>{ const open = ()=>openChat(); window.addEventListener('madbi:open-chat', open);
    return ()=>window.removeEventListener('madbi:open-chat', open); });
  function askAboutResult(result) {
    if (!sqlResults.includes(result)) return;
    setQuestionCandidate(result);
    openChat();
  }

  const sourcePicker = <label className="source-picker">원본 표
    <select value={preview.id} disabled={pending} onChange={event=>{
      const next = sources.find(item=>item.id === event.target.value);
      if (next) showPreview(next);
    }}>
      {!sources.some(item=>item.id === preview.id) && <option value={preview.id} title={preview.id}>{preview.name}</option>}
      {sources.map(item=><option key={item.id} value={item.id} title={item.id}>{item.name}</option>)}
    </select>
  </label>;

  return <OpenResultQuestion.Provider value={{results:sqlResults, open:askAboutResult}}><header className={styles.header} inert={modal || undefined}>
    {record && <Link href="/" prefetch={false} onClick={guardLeave} className={styles.ghost + ' header-back'} title="시작 화면으로 (실행 중인 분석은 계속 진행됩니다)" aria-label="시작 화면으로 돌아가기">← 시작</Link>}
    {leaving && <div className="leave-ask" role="dialog" aria-modal="true" aria-label="저장하지 않은 변경">
      <div className="leave-box"><b>저장하지 않은 변경이 있습니다</b>
        <p>셀과 결과는 이미 이 Mac에 보관되어 있어 나가도 사라지지 않습니다. 저장하면 지금 상태가 ‘버전’으로 남아, 나중에 이 시점으로 되돌릴 수 있습니다.</p>
        <span><button type="button" className="primary" disabled={leaving === 'saving'} onClick={async()=>{ setLeaving('saving'); const ok = await work.save?.(); if (ok) { setLeaving(false); router.push('/'); } else setLeaving(true); }}>{leaving === 'saving' ? '저장 중…' : '저장하고 나가기'}</button>
          <button type="button" disabled={leaving === 'saving'} onClick={()=>{ setLeaving(false); router.push('/'); }}>저장하지 않고 나가기</button>
          <button type="button" className="link" disabled={leaving === 'saving'} onClick={()=>setLeaving(false)}>취소</button></span></div></div>}
    <Link href="/" prefetch={false} onClick={guardLeave} className={styles.name + ' header-home'} title="시작 화면"><img src={mark.src} alt="" width="24" height="24" className="header-mark"/>MAD BI</Link>
    <span className={styles.crumbs}><span>작업공간 / </span>{record ? <AnalysisName id={record.id} fallback={initialSource.name ?? initialSource.id}/> : '시작'}</span>
    <span className={styles.spacer}/>
    <EngineStatus className={styles.status}/>
    <span className={styles.actions}>
    <WorkspaceSearch className={styles.ghost + ' header-quiet header-icon'} onWiki={slug=>setWiki({slug})}/>
    {!record && <SampleData className={styles.ghost + ' header-quiet'}/>}
    <button type="button" className={styles.ghost + ' header-quiet header-icon'} aria-pressed={Boolean(layout.railHidden)} title={layout.railHidden ? '왼쪽 목록 보기' : '왼쪽 목록 숨기기'} aria-label={layout.railHidden ? '왼쪽 목록 보기' : '왼쪽 목록 숨기기'}
      onClick={()=>setLayoutValue({railHidden: !layout.railHidden}, true)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
      </button>
    <button type="button" className={styles.ghost + ' header-quiet'} aria-pressed={Boolean(wiki)} onClick={()=>setWiki(wiki ? null : {})} title="위키: 지표 정의·메모·저장한 분석">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h6"/></svg>
      위키</button>
    <button type="button" className={styles.ghost + ' header-quiet header-icon'} aria-label="도움말" title="도움말 · 기능 안내" onClick={()=>setHelp(true)}>?</button>
    <button type="button" className={styles.ghost + ' header-quiet header-icon'} aria-label="설정" title="설정 · 테마, 기본 에이전트, 저장 공간" onClick={()=>setSettingsOpen(true)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
      </button>
    <a ref={chatEntry} className={styles.chatEntry} aria-controls="madbi-agent-chat" aria-expanded={narrow ? drawer : !dockCollapsed}
      href="#madbi-agent-chat" onClick={event=>{
        event.preventDefault();
        openChat();
      }}>에이전트 대화</a></span>
  </header><main className="workspace" data-dock-collapsed={dockCollapsed || undefined} data-rail-hidden={layout.railHidden || undefined}
    style={{...(layout.rail ? {'--rail-w': layout.rail + 'px'} : {}), ...(layout.dock ? {'--dock-w': layout.dock + 'px'} : {})}}>
    <CellRail tables={tables} source={record ? initialSource : null} cells={record ? railCells : undefined} runs={record ? railRuns : undefined}
      onResize={resize('rail')}/>
    {wiki && <section inert={modal || undefined} className="wiki-section"><WikiView openSlug={wiki.slug} onClose={()=>setWiki(null)}/></section>}
    <section inert={modal || undefined} hidden={Boolean(wiki)}>
    {!record && <HomeStart/>}
    {!record && <details className="analysis-options home-more"><summary>저장한 워크북 열기 · 기본 예제 표로 빠른 계산 · 전체 분석 목록</summary>
      <WorkbookOpen/>
      {sourcePicker}
      <TableQuestion key={JSON.stringify([preview.id,displayedVersion])} source={preview} analysisId={undefined} inputVersion={undefined}/>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1>표 미리보기</h1>
        <ForecastPreparation name={preview.name} sourceId={preview.id} columns={preview.columns} disabled={pending}/>
      </div><h2>{preview.name}</h2><p>원본 ID <code>{preview.id}</code></p>
      <StartAnalysisCell onStart={start} disabled={pending}/>
      <DataGrid source={preview}/><button className="start" onClick={()=>start()} disabled={pending}>
      {pending ? '분석 여는 중…' : '이 표로 분석 시작'}</button>
      <SavedAnalyses/>
    </details>}
    {record && <>
      {tables.error && <p role="alert">{tables.error}</p>}
      <AiAnalysis tables={tables} key={record.id} analysisId={record.id} columns={initialSource.columns} onRuns={setRailRuns}
        onOpenWiki={slug=>setWiki({slug})} sourceName={initialSource.name}/>
      {!initialSource.large && <details className="analysis-options quick-calc"><summary>빠른 계산 (AI 없이 규칙으로 합계·평균·행 수)</summary>
        <TableQuestion key={JSON.stringify([preview.id,displayedVersion])} source={preview} analysisId={record.id} inputVersion={displayedVersion}/>
      </details>}
      {initialSource.large ? <LargeSource source={initialSource} analysisId={record.id}/>
        : <Analysis onCells={setRailCells} sqlResults={sqlResults} comparison={comparison} currentResult={currentResult} closeComparison={() => setOpenedReview(null)} onPythonSelection={setSelectedPythonResult} registerGroupResult={groupResults.register} displayedVersion={displayedVersion} key={JSON.stringify([record.id, initialSource.id])} source={initialSource} record={record}/>}
    </>}
    {error && <p role="alert">{error}</p>}
    </section>
    {help && <HelpPanel onClose={()=>setHelp(false)}/>}
    {settingsOpen && <SettingsPanel onClose={()=>setSettingsOpen(false)} layout={layout} onLayout={setLayoutValue}/>}
    {modal && <div className="chat-backdrop" aria-hidden="true" onClick={closeChat}/>}
    <aside ref={panel} role={modal ? 'dialog' : undefined} aria-modal={modal || undefined}
      data-open={drawer || undefined} onKeyDown={event=>{
        if (modal && event.key === 'Escape') {event.preventDefault();closeChat();}
      }} id="madbi-agent-chat" tabIndex={-1} aria-label="에이전트 대화 패널" className="chat-panel">
      {/* The old provider review (login paths that were never approved) is retired:
          the agent chat signs in with the CLIs on this Mac. */}
      {!narrow && <Splitter side="dock" onResize={resize('dock')}/>}
      <div className="direct-chat"><AgentChat onClose={closeChat} closeLabel={narrow ? '닫기' : '대화 접기'}/></div>
    </aside></main></OpenResultQuestion.Provider>;
}
