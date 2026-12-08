'use client';

import { CentralForecast } from './CentralForecast';
import GroupSum from './GroupSum';
import CollaborationResult, { ExecutionTable } from './CollaborationResult';
import ReturnToAnalyses from './ReturnToAnalyses';
import { ChartCell, ConfiguredCellControls } from './ChartCells';
import ColumnFrequency from './ColumnFrequency';
import { frequencyChartType, pairCountType } from '../lib/chart-settings';
import PairFrequency, { PivotCell } from './PairFrequency';
import SavedCsvAggregate from './SavedCsvAggregate';
import SavedSqlExample from './SavedSqlExample';
import FixedRowCount from './FixedRowCount';
import { saveStatusText } from '../lib/save-status.mjs';
import PythonHelp, { sha256 } from './PythonHelp';
import PythonCellExample from './PythonCellExample';
import PythonGroupRatio from './PythonGroupRatio';
import PythonColumnSummary from './PythonColumnSummary';
import { pythonSummaryMode } from '../lib/python-column-summary.mjs';
import { pythonExample } from '../lib/python-cell-example.mjs';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

function RowCountReference({ result, producerNumber }) {
  const [selected, setSelected] = useState(null);
  const available = result?.status === 'success';
  const showing = available && result.token === selected;
  let note = '참조할 결과가 없습니다.';
  if (result?.status === 'running') note = selected ? '다시 계산 중' : '계산 중';
  if (available) note = selected && !showing ? '새 결과 있음 · 다시 참조' : '';

  return <div aria-label="직전 SQL 결과 참조" role="group">
    <p>SQL 셀 {producerNumber} · 고정 예제 row_count · SQL 초안 미실행 · 이 화면에서만 참조</p>
    <button type="button" disabled={!available || showing} onClick={() => setSelected(result.token)}>
      {showing ? '참조 중' : selected ? '다시 참조' : '직전 SQL 행 수 참조'}
    </button>
    <div role="status">{showing ? <output>row_count {result.count}</output> : note}</div>
  </div>;
}

function DraftChangePreview({ saved, draft }) {
  const before = saved.split('\n');
  const after = draft.split('\n');
  let first = 0;
  while (first < before.length && first < after.length && before[first] === after[first]) first++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > first && endAfter > first && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  function excerpt(lines, end) {
    if (first === end) return <p>해당 줄 없음</p>;
    return <pre>{lines.slice(first, end).map((line, index) => (first + index + 1) + ' │ ' + line).join('\n')}</pre>;
  }
  return <details>
    <summary>저장본 대비 초안 변경 범위 보기</summary>
    <strong>현재 화면의 마지막 저장본</strong>{excerpt(before, endBefore)}
    <strong>미저장 초안</strong>{excerpt(after, endAfter)}
  </details>;
}

function CellReviewComparison({ comparison, currentResult, sourceId, displayedVersion, saved, draft, saving, close }) {
  const {review, attachment} = comparison;
  const panel = useRef(null);
  const [version, setVersion] = useState(null);
  useEffect(() => {
    panel.current.focus({preventScroll:true});
    panel.current.scrollIntoView({block:'center'});
  }, [comparison]);
  useEffect(() => {
    let active = true;
    sha256(saved).then(hash => { if (active) setVersion({saved, hash}); }).catch(() => {});
    return () => { active = false; };
  }, [saved]);
  const hash = version?.saved === saved ? version.hash : null;
  const changed = attachment.sourceId !== sourceId || (displayedVersion && displayedVersion !== attachment.inputVersion) ||
    (hash && hash !== attachment.codeVersion);
  return <section ref={panel} tabIndex={-1} aria-label="원 셀 검토 대조">
    <h4>{review.providerName} · {review.modelName} 검토 의견</h4>
    <p>{review.isolated === true ? '격리 시험 · 검토 전달' : '출처 미확인'}</p>
    <p style={{whiteSpace:'pre-wrap'}}>{review.answer}</p>
    <p>검토 당시 셀 {attachment.cellId} · 실행 {attachment.executionId} · 입력판 {attachment.inputVersion} · 코드판 {attachment.codeVersion}</p>
    {attachment.kind === 'sql'
      ? <ExecutionTable caption="검토 당시 SQL 결과" columns={attachment.columns} rows={attachment.rows}/>
      : <p>검토 당시 Python 요약 · {attachment.columnName} · 숫자 개수 {attachment.count} · 합계 {attachment.sum ?? '—'}</p>}
    <p>현재 입력판 {displayedVersion ?? '미확인'} · 현재 저장 코드판 {saving ? '저장 중' : hash ?? '미확인'}
      {draft !== saved && ' · 저장되지 않은 편집 있음'}</p>
    {draft !== saved && <DraftChangePreview saved={saved} draft={draft}/>}
    <p>{saving ? '저장 중 · 판본 대조 보류' : changed ? '검토 당시와 현재 저장 판본이 다릅니다.'
      : hash && displayedVersion ? '검토 당시와 현재 저장 판본이 같습니다.' : '현재 저장 판본 대조 미확인'}</p>
    <p>현재 화면에서 대조 가능한 실행 {currentResult?.executionId ?? '미확인'}
      {currentResult && (currentResult.executionId === attachment.executionId ? ' · 검토 당시 실행과 같음' : ' · 검토 당시와 다른 실행')}</p>
    <button type="button" onClick={close}>대조 닫기</button>
  </section>;
}

function Editor({ ratioSource,setRatioSource, registeredSqlResults, comparison, currentResult, closeComparison, selectedPythonResult, setSelectedPythonResult, registerGroupResult, analysisId, source, displayedVersion, cell, url, number, inclusionUrl, csvSource, result, publish, children }) {
  const field = useRef(null);
  useEffect(()=>{
    if (window.location?.hash === '#cell-'+cell.id) field.current?.focus();
  },[cell.id]);
  const language = { sql: 'SQL', python: 'Python' }[cell.kind];
  const [draft, setDraft] = useState(cell.content);
  const [saved, setSaved] = useState(cell.content);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(null);
  const [currentSaved, setCurrentSaved] = useState(null);
  const [error, setError] = useState('');
  const [included, setIncluded] = useState(Boolean(cell.included));
  const [changingMembership, setChangingMembership] = useState(false);
  async function changeMembership(nextIncluded) {
    setChangingMembership(true);
    setError('');
    try {
      const response = await fetch(inclusionUrl, {
        method: nextIncluded ? 'PUT' : 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cell.id }),
      });
      if (!response.ok) throw new Error();
      setIncluded(nextIncluded);
    } catch {
      setError(nextIncluded ? '앱에 추가하지 못했습니다. 다시 시도해 주세요.' : '앱에서 제외하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setChangingMembership(false);
    }
  }
  async function save() {
    setSaving(true);
    setSubmitted(draft);
    setCurrentSaved(null);
    setError('');
    try {
      const response = await fetch(url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cell.id, content: draft }),
      });
      if (!response.ok) throw new Error();
      setSaved(draft);
      if (response.status === 204 && csvSource && language) {
        const codeVersion = await sha256(draft).catch(() => null);
        if (codeVersion) setCurrentSaved({ analysisId, cellId: cell.id, codeVersion });
      }
    } catch {
      setError('저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setSaving(false);
      setSubmitted(null);
    }
  }
  const pythonReady = Boolean(displayedVersion && !saving && draft === pythonExample && saved === pythonExample);
  const summaryMode = pythonSummaryMode(saved);
  const summaryReady = Boolean(displayedVersion && !saving && draft === saved && summaryMode);
  return <div id={'cell-block-'+cell.id} className="text-cell" data-return-dirty={draft !== saved || undefined}
    data-return-pending={saving || undefined}><label>{language ? language + ' 초안 셀' : '텍스트 셀'} {number}
    <textarea id={'cell-'+cell.id} ref={field} className={language ? cell.kind + '-draft' : undefined} spellCheck={language ? false : undefined} value={draft} onChange={e => setDraft(e.target.value)} rows={3}/>
  </label><button onClick={save} disabled={saving || saved === draft}>저장</button>
    {!language && <button disabled={included || changingMembership || saving || draft !== saved} onClick={() => changeMembership(true)}>
      {included ? '앱에 추가됨' : '앱에 추가'}
    </button>}
    {included && <button disabled={changingMembership} onClick={() => changeMembership(false)}>앱에서 제외</button>}
    <span role="status">{saveStatusText({ saving, submitted, draft, saved })}</span>
    {csvSource && cell.kind === 'sql' && displayedVersion && !saving && draft === saved &&
      <SavedCsvAggregate registerGroupResult={registerGroupResult} key={JSON.stringify(["saved-csv-aggregate",analysisId,cell.id,displayedVersion,saved])}
        analysisId={analysisId} cellId={cell.id} inputVersion={displayedVersion} saved={saved}/>}
    {language && <details>
      <summary>마지막 저장 내용 보기</summary>
      <pre>{saved}</pre>
    </details>}
    {cell.kind === 'sql' && <SavedSqlExample key={saved} cellId={cell.id} saved={saved} ready={!saving && draft === saved}/>}
    {cell.kind === 'sql' && displayedVersion && !saving && draft === saved && <GroupSum setRatioSource={setRatioSource} registeredSqlResults={registeredSqlResults} registerGroupResult={registerGroupResult}
      key={JSON.stringify([analysisId,cell.id,source.id,displayedVersion,saved])} analysisId={analysisId}
      cellId={cell.id} sourceId={source.id} columns={source.columns} inputVersion={displayedVersion} saved={saved}/>}
    {csvSource && cell.kind === 'sql' && <FixedRowCount analysisId={analysisId} cellId={cell.id} inputVersion={displayedVersion} saved={saved}
      currentSaved={currentSaved} result={result} publish={publish} language="SQL" url={url + '/' + cell.id + '/row-count'}/>}
    {csvSource && cell.kind==='python' && ratioSource?.sourceId===source.id && ratioSource.inputVersion===displayedVersion &&
      <PythonGroupRatio key={JSON.stringify([ratioSource.executionId,saved,draft===saved,saving])}
        sql={ratioSource} cellId={cell.id} saved={saved} ready={!saving && draft===saved} url={url}/>}
    {csvSource && cell.kind === 'python' && <PythonCellExample
      key={JSON.stringify([analysisId, cell.id, displayedVersion, pythonReady])} ready={pythonReady}
      analysisId={analysisId} cellId={cell.id} inputVersion={displayedVersion} url={url + '/' + cell.id + '/python-example'}/>}
    {csvSource && cell.kind === 'python' && <PythonColumnSummary
      key={JSON.stringify(["python-column-summary", analysisId, cell.id, displayedVersion, summaryReady, summaryMode?.codeVersion])}
      ready={summaryReady} savedExpression={saved} selectedPythonResult={selectedPythonResult} setSelectedPythonResult={setSelectedPythonResult}
      columns={source.columns} analysisId={analysisId} cellId={cell.id}
      inputVersion={displayedVersion} url={url + '/' + cell.id + (summaryMode?.operation === 'sum' ? '/python-sum' : '/python-summary')}/>}
    {cell.kind === 'python' && <PythonHelp savedDraft={saved} url={url + '/' + cell.id + '/help-requests'}
      ready={!saving && draft === saved && Boolean(saved.trim())}/>}
    {language && displayedVersion && !saving && draft === saved && <CollaborationResult
      key={JSON.stringify([analysisId,cell.id,displayedVersion,saved])} analysisId={analysisId}
      cellId={cell.id} inputVersion={displayedVersion} saved={saved}/>}
    {comparison && <CellReviewComparison comparison={comparison} currentResult={currentResult} close={closeComparison}
      sourceId={source.id} displayedVersion={displayedVersion} saved={saved} draft={draft} saving={saving}/>}
    {cell.kind === 'text' && <CentralForecast analysisId={analysisId} sourceId={source.id}
      inputVersion={displayedVersion} cellId={cell.id}/>}
    {children}
    {error && <p role="alert">{error}</p>}</div>;
}

export default function TextCells({ registeredSqlResults, comparison, currentResult, closeComparison, onPythonSelection, registerGroupResult, analysisId, csvSource, source, displayedVersion, cells, setCells }) {
  const url = '/api/analyses/' + analysisId + '/cells';
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inclusionUrl = "/api/analyses/" + analysisId + "/app-cells";
  const [pendingPivotCount, setPendingPivotCount] = useState(0);
  function pivotPendingChanged(pending) {
    setPendingPivotCount(count => count + (pending ? 1 : -1));
  }
  const configuredLock = useRef(false);
  const [sendingSettings, setSendingSettings] = useState(false);
  const addIds = useRef({});
  const notebook = useRef(null);
  const [selectedPythonResult, setSelectedPythonResult] = useState(null);
  useLayoutEffect(() => {
    if (!onPythonSelection || !selectedPythonResult) return;
    onPythonSelection(selectedPythonResult);
    return () => onPythonSelection(current => current === selectedPythonResult ? null : current);
  }, [onPythonSelection, selectedPythonResult]);
  const [ratioSource,setRatioSource]=useState(null);
  const registerSqlResult=useCallback(result=>{
    setRatioSource(current=>current?.cellId===result.cellId ? null : current);
    return registerGroupResult?.(result);
  },[registerGroupResult]);
  const [sqlResults, setSqlResults] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) throw new Error();
        setCells(await res.json());
      } catch {
        if (!controller.signal.aborted) setError('셀을 불러오지 못했습니다.');
      }
    }
    load();
    return () => controller.abort();
  }, [url, attempt]);
  async function add(kind) {
    setAdding(true);
    setError('');
    addIds.current[kind] ??= crypto.randomUUID();
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: addIds.current[kind], kind }),
      });
      if (!res.ok) throw new Error();
      const cell = await res.json();
      setCells(previous => previous.some(item => item.id === cell.id) ? previous : [...previous, cell]);
      delete addIds.current[kind];
    } catch {
      setError('셀을 추가하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setAdding(false);
    }
  }
  const base = { sourceId: source.id, version: displayedVersion };
  const axis = column => ({ column: Number(column), name: source.columns[column] });
  function controls(kind, settings, ready) {
    return <ConfiguredCellControls kind={kind} settings={settings} ready={ready} cells={cells} setCells={setCells}
      url={url} source={source} version={displayedVersion} lock={configuredLock}
      busy={sendingSettings} setBusy={setSendingSettings}/>;
  }
  return <div className="notebook" ref={notebook}><h2>워크북 노트북</h2>
    <p className="notebook-note"><small>텍스트·SQL·Python 셀을 직접 쌓아 .madbi 워크북으로 저장하는 이전 방식입니다. 자연어 분석 셀은 위 ‘분석 셀’에 있습니다.</small></p>
    <ReturnToAnalyses notebook={notebook}/>
    <a href={pendingPivotCount ? undefined : "/analysis/" + analysisId + "/preview"}
      role="link" aria-disabled={pendingPivotCount > 0 || undefined} tabIndex={0}>로컬 앱 미리보기</a>
    <span role="status">{pendingPivotCount > 0 && '조합표 추가 확인 중입니다. 확인이 끝나면 미리보기를 열 수 있습니다.'}</span>
    <details className="analysis-options"><summary>열 빈도 · 조합표</summary>
    <ColumnFrequency source={source} chartControls={(column, ready) =>
      controls('chart', column === '' ? null : { ...base, ...axis(column), type: frequencyChartType }, ready)}/>
    <PairFrequency source={source} pivotControls={(first, second, ready) =>
      controls('pivot', first === '' || second === '' ? null :
        { ...base, axes: [axis(first), axis(second)], type: pairCountType }, ready)}/>
    </details>
    {cells?.map((cell, i) => {
      if (cell.kind === 'chart') return <div className="cell-block" id={'cell-block-'+cell.id} key={cell.id}><ChartCell inclusionUrl={inclusionUrl} cell={cell} number={i + 1} source={source} version={displayedVersion}/></div>;
      if (cell.kind === 'pivot') return <div className="cell-block" id={'cell-block-'+cell.id} key={cell.id}><PivotCell onPendingChange={pivotPendingChanged} inclusionUrl={inclusionUrl} cell={cell} number={i + 1} source={source} version={displayedVersion}/></div>;
      if (!['text', 'sql', 'python'].includes(cell.kind)) return null;
      const previous = cells[i - 1];
      return <Editor ratioSource={ratioSource} setRatioSource={setRatioSource} registeredSqlResults={registeredSqlResults} comparison={comparison?.attachment.cellId === cell.id && comparison.attachment.kind === cell.kind ? comparison : null}
        currentResult={currentResult} closeComparison={closeComparison} selectedPythonResult={cell.kind === 'python' ? selectedPythonResult : null}
        setSelectedPythonResult={cell.kind === 'python' ? setSelectedPythonResult : undefined} registerGroupResult={registerSqlResult} key={cell.id} source={source} displayedVersion={displayedVersion} analysisId={analysisId} cell={cell} csvSource={csvSource} url={url}
        inclusionUrl={inclusionUrl} number={i + 1} result={sqlResults[cell.id]}
        publish={next => {
          if (next) setRatioSource(current=>current?.cellId===cell.id ? null : current);
          setSqlResults(old => ({ ...old, [cell.id]: next }));
        }}>
        {csvSource && cell.kind === 'text' && previous?.kind === 'sql' &&
          <RowCountReference key={previous.id} producerNumber={i} result={sqlResults[previous.id]}/>}
      </Editor>;
    })}
    <button disabled={!cells || adding} onClick={() => add('text')}>텍스트 셀 추가</button>
    <button disabled={!cells || adding} onClick={() => add('sql')}>SQL 셀 추가</button>
    <button disabled={!cells || adding} onClick={() => add('python')}>Python 셀 추가</button>
    {error && <p role="alert">{error} {!cells && <button onClick={() => {setError(''); setAttempt(n => n + 1);}}>다시 불러오기</button>}</p>}
  </div>;
}
