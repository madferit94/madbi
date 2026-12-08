'use client';

import {useRef, useState} from 'react';
import DataGrid from './DataGrid';
import {GroupSumChart} from './GroupSum';

function WorkbookChart({chart, rows, color}) {
  const columns = [chart.x, chart.y];
  if (!rows.length) return <p>조건에 맞는 행이 없습니다.</p>;
  if (chart.kind === 'bar') {
    return <GroupSumChart caption={chart.chartId} color={color} result={{columns, rows}}/>;
  }
  const values = rows.filter(([, value]) => value !== null).map(([, value]) => Number(value));
  if (!values.length) return <p>선을 그릴 수 있는 값이 없습니다.</p>;
  const low = Math.min(...values), high = Math.max(...values);
  const start = Date.parse(rows[0][0]), end = Date.parse(rows[rows.length - 1][0]);
  let path = '';
  let connected = false;
  const points = rows.map(([date, value]) => {
    if (value === null) {
      connected = false;
      return null;
    }
    const x = start === end ? 240 : 8 + 464 * (Date.parse(date) - start) / (end - start);
    const y = low === high ? 70 : 132 - 124 * (Number(value) - low) / (high - low);
    path += (connected ? ' L' : ' M') + x + ' ' + y;
    connected = true;
    return <circle key={date} cx={x} cy={y} r="3" fill={color}><title>{date} · {value}</title></circle>;
  });
  return <figure style={{margin:'1rem 0'}}>
    <figcaption>{chart.x}별 {chart.y} · {rows[0][0]} ~ {rows[rows.length - 1][0]}</figcaption>
    <svg role="img" aria-label={chart.chartId+' 선 차트'} viewBox="0 0 480 140" style={{width:'100%',maxHeight:220}}>
      <path d={path} fill="none" stroke={color} strokeWidth="2"/>
      {points}
    </svg>
  </figure>;
}

function WorkbookFilter({file, chart, columns, drafts, draftKey, busy, begin, finish, onResult}) {
  const [column, setColumn] = useState(chart.filter?.column ?? '');
  const [value, setValue] = useState(chart.filter?.eq ?? '');
  const [error, setError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [diskBusy, setDiskBusy] = useState(false);
  async function accessDiskDraft(save) {
    setDiskBusy(true);
    try {
      const path = JSON.parse(draftKey).map(encodeURIComponent).join('/');
      const response = await fetch('/api/workbooks/drafts/'+path, save
        ? {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({column,value})}
        : {cache:'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (save && data?.saved) setDraftNotice('이 기기에 조건 초안을 저장했습니다.');
      else if (!save && data === null) setDraftNotice('이 차트에 저장된 기기 초안이 없습니다.');
      else if (!save && typeof data?.value === 'string' && (columns.includes(data.column) || data.column === '')) {
        setColumn(data.column);
        setValue(data.value);
        setDraftNotice('기기 초안을 불러왔습니다. 계산하려면 조건 적용을 누르세요.');
      } else throw Error();
    } catch { setDraftNotice('기기 초안을 처리하지 못했습니다.'); }
    finally { setDiskBusy(false); }
  }
  function saveDraft() {
    drafts.set(draftKey,{column,value});
    setDraftNotice('이 창에 조건 초안을 보관했습니다.');
  }
  function restoreDraft() {
    const saved = drafts.get(draftKey);
    if (!saved) return;
    setColumn(saved.column);
    setValue(saved.value);
    setDraftNotice('조건 초안을 불러왔습니다. 계산하려면 조건 적용을 누르세요.');
  }
  async function apply(event) {
    event.preventDefault();
    if (!begin()) return;
    setError('');
    const filter = column ? {column, eq:value} : null;
    try {
      const edit = {sessionId:chart.sessionId, chartId:chart.chartId, filter};
      const response = await fetch('/api/workbooks/open', {method:'POST', body:file,
        headers:{'x-madbi-workbook-filter':encodeURIComponent(JSON.stringify(edit))}});
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '조건을 적용할 수 없습니다.');
      if (data.chart.chartId !== chart.chartId || data.chart.sessionId !== chart.sessionId ||
          data.result.chartId !== chart.chartId || data.result.sessionId !== chart.sessionId ||
          data.result.datasetId !== chart.datasetId) throw Error('워크북 결과를 확인할 수 없습니다.');
      onResult(data);
    } catch (e) { setError(e.message); }
    finally { finish(); }
  }
  return <form onSubmit={apply}><fieldset disabled={diskBusy} style={{border:0,margin:0,padding:0}}>
    <label>조건 열 <select value={column} disabled={busy} onChange={e=>{setColumn(e.target.value);setValue('');}}>
      <option value="">전체 행</option>{columns.map(name=><option key={name}>{name}</option>)}
    </select></label>
    {column && <label>같은 값 <input value={value} disabled={busy} onChange={e=>setValue(Array.from(e.target.value).slice(0,80).join(''))}/></label>}
    <button disabled={busy || Boolean(column && !value)}>조건 적용</button>
    {draftKey && <>
      <button type="button" disabled={busy} onClick={saveDraft}>이 창에 조건 초안 보관</button>
      {drafts.has(draftKey) && <button type="button" disabled={busy} onClick={restoreDraft}>보관한 초안 불러오기</button>}
      <button type="button" disabled={busy} onClick={()=>accessDiskDraft(true)}>이 기기에 초안 저장</button>
      <button type="button" disabled={busy} onClick={()=>accessDiskDraft(false)}>기기 초안 불러오기</button>
      {draftNotice && <p role="status">{draftNotice}</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </fieldset></form>;
}

function SaveEditedWorkbook({book}) {
  const [id,setId] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const pending = useRef(false);
  async function prepare() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setId('');
    try {
      const selections = book.charts.map((chart,index)=>({
        chartId:chart.chartId, sessionId:chart.sessionId, filter:chart.filter,
        definitionSha256:book.results[index].definitionSha256
      }));
      const response = await fetch('/api/workbooks/revisions',{method:'POST',
        body:new Blob([JSON.stringify(selections)+'\n',book.file])});
      const data = await response.json();
      if (!response.ok || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(data.id))
        throw Error(data.error || '편집본을 확인할 수 없습니다.');
      setId(data.id);
    } catch (e) { setError(e.message); }
    finally { pending.current=false;setBusy(false); }
  }
  return <div><button type="button" disabled={busy} onClick={prepare}>적용한 조건으로 편집본 준비</button>{' '}
    {id && <a data-workbook-revision={id} download={'madbi-'+id+'.madbi'} href={'/api/workbooks/revisions/'+id}>새 워크북 파일 저장</a>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function WorkbookOpen() {
  const attempt = useRef(0);
  const drafts = useRef(new Map());
  const [book, setBook] = useState(null);
  const [chartViews, setChartViews] = useState({});
  const [sessionId, setSessionId] = useState('');
  const [message, setMessage] = useState('');

  const inFlight = useRef(new Set());
  const [pendingKeys, setPendingKeys] = useState(new Set());

  function beginFilter(key) {
    if (inFlight.current.has(key)) return false;
    inFlight.current.add(key);
    setPendingKeys(new Set(inFlight.current));
    return true;
  }
  function finishFilter(key) {
    inFlight.current.delete(key);
    setPendingKeys(new Set(inFlight.current));
  }

  async function choose(event) {
    const id = ++attempt.current;
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setMessage('저장된 원본과 결과를 대조하고 있습니다.');
    try {
      if (!/\.madbi$/i.test(file.name) || file.size > 1048576)
        throw Error('1 MiB 이하의 .madbi v1 파일을 선택해 주세요.');
      const response = await fetch('/api/workbooks/open', {method:'POST', body:file});
      const data = await response.json();
      if (id !== attempt.current) return;
      if (!response.ok) throw Error(data.error || '워크북을 열 수 없습니다.');
      let fileHash = null;
      if (globalThis.crypto?.subtle) {
        const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        fileHash = Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
      }
      if (id !== attempt.current) return;
      setChartViews({});
      setBook({...data, file, fileHash, openId:id});
      setSessionId(data.sessions[0]?.sessionId ?? '');
      setMessage('');
    } catch (error) {
      if (id === attempt.current) setMessage(error.message || '워크북을 열 수 없습니다.');
    }
  }

  const charts = book?.charts.filter(chart => chart.sessionId === sessionId) ?? [];
  return <details><summary>저장한 워크북 열기</summary>
    <label>워크북 v1 <input type="file" accept=".madbi" onChange={choose}/></label>
    {message && <p role="status">{message}</p>}
    {book && <section aria-label="열린 워크북"><h2>{book.projectId}</h2>
      {book.sessions.length > 0 && <label>저장된 세션 <select value={sessionId} onChange={e=>setSessionId(e.target.value)}>
        {book.sessions.map(item=><option key={item.sessionId}>{item.sessionId}</option>)}
      </select></label>}
      {!charts.length && <p>이 세션에 저장된 결과가 없습니다.</p>}
      {charts.map(chart => {
        const result = book.results.find(item => item.chartId === chart.chartId && item.sessionId === sessionId);
        const filterKey = JSON.stringify([book.openId, chart.sessionId, chart.chartId]);
        const display = chartViews[filterKey] ?? {};
        const view = display.view ?? '표와 차트';
        function changeDisplay(change) {
          setChartViews(previous=>({...previous,[filterKey]:{...previous[filterKey],...change}}));
        }
        function updateChart(data) {
          setBook(previous=>{
            if (previous?.openId !== book.openId) return previous;
            return {...previous, edited:true, charts:previous.charts.map(c=>c===chart ? data.chart : c),
              results:previous.results.map(r=>r===result ? data.result : r)};
          });
        }
        return <section key={book.openId+'-'+chart.chartId}><h3>{chart.chartId}</h3>
          <p>{chart.datasetId} · {chart.specialistId === 'local.mean@1' ? '평균' : '합계'}{chart.filter && ' · '+chart.filter.column+' = '+chart.filter.eq}</p>
          <WorkbookFilter drafts={drafts.current}
            draftKey={book.fileHash && JSON.stringify([book.fileHash,chart.sessionId,chart.chartId])}
            key={result.definitionSha256} busy={pendingKeys.has(filterKey)}
            begin={()=>beginFilter(filterKey)} finish={()=>finishFilter(filterKey)} file={book.file} chart={chart} columns={book.filterColumns?.[chart.datasetId] ?? []} onResult={updateChart}/>
          <label>결과 보기 <select value={view} onChange={event=>{
            const selected = event.target.value;
            changeDisplay({view:selected});
          }}>
            <option>표와 차트</option><option>표만</option><option>차트만</option>
          </select></label>
          {view !== '표만' && <>
            <button type="button" aria-pressed={Boolean(display.plum)}
              onClick={()=>changeDisplay({plum:!display.plum})}>화면에 자주색 사용</button>
            <WorkbookChart chart={chart} rows={result.rows} color={display.plum ? '#6b5387' : chart.color}/>
          </>}
          {view !== '차트만' && <DataGrid source={{name:chart.chartId,columns:[chart.x,chart.y],rows:result.rows.map(([key,value])=>[key,value ?? 'NULL'])}}/>}
        </section>;
      })}
      {book.edited && pendingKeys.size===0 && <SaveEditedWorkbook
        key={JSON.stringify([book.openId,...book.results.map(result=>result.definitionSha256)])} book={book}/>}
    </section>}
  </details>;
}
