'use client';

import {useEffect,useRef,useState} from 'react';
import {GroupSumChart} from './GroupSum';
import {ExecutionTable} from './CollaborationResult';
import {ConditionEditor,ResultCode} from './ResultCode';

function GroupResultView({result}) {
  const [view,setView] = useState('표와 차트');
  const [color,setColor] = useState('기본색');
  const figure = useRef(null);
  const [exportReady,setExportReady] = useState(false);
  const [exportError,setExportError] = useState('');
  useEffect(()=>setExportReady(typeof window.webkit?.messageHandlers?.madbiChartPNG?.postMessage === 'function'),[]);
  function exportChart() {
    setExportError('');
    try {
      const current = figure.current;
      if (current?.dataset.executionId !== result.executionId) throw Error();
      const rows = Array.from(current.querySelectorAll('li'), (item,index)=>{
        const [label,value] = Array.from(item.querySelectorAll('span'),span=>span.textContent);
        if (label!==result.rows[index]?.[0] || value!==String(result.rows[index][1])) throw Error();
        const svg=item.querySelector('svg'), bar=svg.querySelector('rect'), zero=svg.querySelector('line');
        const box=svg.viewBox.baseVal;
        return {label,value,viewBox:[box.x,box.y,box.width,box.height],
          rect:[bar.x.baseVal.value,bar.y.baseVal.value,bar.width.baseVal.value,bar.height.baseVal.value],
          fill:getComputedStyle(bar).fill,
          zero:[zero.x1.baseVal.value,zero.y1.baseVal.value,zero.x2.baseVal.value,zero.y2.baseVal.value],
          stroke:getComputedStyle(zero).stroke};
      });
      if (!rows.length || rows.length!==result.rows.length) throw Error();
      window.webkit.messageHandlers.madbiChartPNG.postMessage({version:1,executionId:result.executionId,
        caption:current.querySelector('figcaption').textContent,columns:[...result.columns],rows});
    } catch {setExportError('이 실행의 차트 저장을 요청하지 못했습니다.');}
  }
  return <>
    <label>결과 보기 <select value={view} onChange={event=>setView(event.target.value)}>
      {['표와 차트','표만','차트만'].map(option=><option key={option}>{option}</option>)}
    </select></label>{' '}
    {view!=='표만' && <label>막대 색 <select value={color} onChange={event=>setColor(event.target.value)}>
      <option>기본색</option><option>자주색</option>
    </select></label>}
    {view!=='표만' && <GroupSumChart result={result} caption={result.label}
      color={color==='자주색'?'#6b5387':undefined} figureRef={figure}/>}
    {exportReady && view!=='표만' && result.rows.every(([,value])=>value!==null) && <button type="button" onClick={exportChart}>차트 PNG 저장</button>}
    {exportError && <p role="status">{exportError}</p>}
    {view!=='차트만' && <ExecutionTable caption={result.label} columns={result.columns} rows={result.rows}/>}
  </>;
}

function portableGroup(result, analysisId) {
  return result?.kind === 'group' && !result.truncated && result.analysisId === analysisId &&
    result.sourceId === 'csv-'+analysisId && result.inputVersion === result.sourceId &&
    ['sum','mean'].includes(result.calculation?.operation);
}

function PairedWorkbookLink({current, saved, analysisId}) {
  if (!portableGroup(current,analysisId) || !portableGroup(saved,analysisId) ||
      current.executionId === saved.executionId) return null;
  // The server refuses these two cases as a whole; say why before the click.
  if (saved.workbookBlock === 'source_digest_missing')
    return <p><small>이 분석은 원본 확인 정보(해시) 없이 가져온 이전 분석이라 워크북으로 저장할 수 없습니다. 다시 계산하거나 고정해도 달라지지 않습니다. 같은 CSV를 새 분석으로 가져온 뒤 그 분석에서 계산해 저장해 주세요.</small></p>;
  if (saved.workbookEvidence === false)
    return <p><small>이 고정 결과는 판본 근거 없이 저장된 이전 방식 기록이라 현재 결과와 한 워크북에 넣을 수 없습니다. 같은 질문을 다시 계산해 새로 고정하면 함께 저장할 수 있습니다.</small></p>;
  const kinds = new Map();
  let conflict = null;
  for (const item of [current,saved])
    for (const [name,kind] of [[item.calculation.groupColumn,'category'],[item.calculation.valueColumn,'decimal'],
        ...(item.filter ? [[item.filter.column,'category']] : [])]) {
      if (kinds.has(name) && kinds.get(name) !== kind) conflict = name;
      kinds.set(name,kind);
    }
  if (conflict !== null)
    return <p><small>‘{conflict}’ 열을 한 결과는 그룹·조건으로, 다른 결과는 값으로 사용해 한 워크북에 담을 수 없습니다. 현재 결과는 위의 ‘이 실행을 워크북으로 저장’으로 저장하고, 이 고정 결과는 같은 질문을 다시 계산해 현재 결과로 만든 뒤 같은 방법으로 저장해 주세요.</small></p>;
  const params = new URLSearchParams({analysisId,executionId:current.executionId,companionId:saved.executionId});
  return <p data-paired-execution={current.executionId} data-pinned-execution={saved.executionId}>
    <a download={'madbi-pair-'+current.executionId+'-'+saved.executionId+'.madbi'} href={'/api/workbooks/export?'+params}>
      현재 결과와 이 고정 결과를 한 워크북으로 저장</a>
    <small> 두 실행 파일(이름이 madbi-pair-로 시작) · 현재 실행 {current.executionId} · 고정 실행 {saved.executionId} · 원본의 모든 행에서 포함할 열 · {[...kinds.keys()].join(', ')}</small>
  </p>;
}

function ProjectPins({analysisId, current}) {
  const [pins,setPins] = useState([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const url = '/api/analyses/'+analysisId+'/pinned-results';
  // Read the list again for every new calculation: whether an older pin can still
  // be saved depends on what the server remembers now, not on when this view opened.
  // The same is done when the window regains focus or a pinned card is opened,
  // because calculations in another window can also push an old run out of memory.
  const currentId = current?.executionId;
  const [refresh,setRefresh] = useState(0);
  useEffect(()=>{
    const again = ()=>setRefresh(count=>count+1);
    window.addEventListener('focus',again);
    return ()=>window.removeEventListener('focus',again);
  },[]);
  useEffect(()=>{
    const controller = new AbortController();
    fetch(url,{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if (!response.ok) throw Error();
      const stored = await response.json();
      if (!controller.signal.aborted) setPins(previous=>{
        const ids = new Set(stored.map(pin=>pin.executionId));
        return [...stored,...previous.filter(pin=>!ids.has(pin.executionId))];
      });
    }).catch(()=>{if (!controller.signal.aborted) setError('고정한 결과를 읽지 못했습니다.');});
    return ()=>controller.abort();
  },[url,currentId,refresh]);

  async function pin() {
    setBusy(true);setError('');
    try {
      const {executionId,questionId} = current;
      const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({executionId,questionId})});
      if (!response.ok) throw Error();
      const saved = await response.json();
      if (saved.executionId!==executionId || saved.questionId!==questionId || saved.analysisId!==analysisId) throw Error();
      setPins(previous=>previous.some(p=>p.executionId===executionId)?previous:[...previous,saved]);
    } catch {setError('결과 고정을 확인하지 못했습니다.');}
    finally {setBusy(false);}
  }
  const included = current && pins.some(pin=>pin.executionId===current.executionId);
  return <>
    {current && <button type="button" disabled={busy || included} onClick={pin}>
      {included?'프로젝트에 고정됨':'현재 결과를 프로젝트에 고정'}</button>}
    {error && <p role="status">{error}</p>}
    {pins.length>0 && <section aria-label="프로젝트에 고정한 결과"><h3>프로젝트에 고정한 결과</h3>
      {pins.map(saved=><details key={saved.executionId} onToggle={event=>{if (event.currentTarget.open) setRefresh(count=>count+1);}}><summary>{saved.question} · 고정 당시 결과</summary>
        <p>질문 ID {saved.questionId} · 실행 ID {saved.executionId} · 입력판 {saved.inputVersion}</p>
        {saved.kind==='group' && saved.rows.length>0 && <GroupSumChart result={saved} caption={saved.label}/>}
        <PairedWorkbookLink current={current} saved={saved} analysisId={analysisId}/>
        <ExecutionTable caption="고정 당시 값" columns={saved.columns} rows={saved.rows}/>
      </details>)}
    </section>}
  </>;
}

export default function TableQuestion({source,analysisId,inputVersion}) {
  const [question,setQuestion]=useState('');
  const [result,setResult]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  function run(event) {
    event.preventDefault();
    ask(question);
  }
  async function ask(question) {
    if (active.current || !question.trim()) return;
    const task=new AbortController();
    active.current=task;
    setBusy(true);setMessage('');setResult(null);
    try {
      const response=await fetch('/api/table-question',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sourceId:source.id,analysisId,inputVersion,question}),signal:task.signal});
      const data=await response.json();
      if (task.signal.aborted) return;
      if (!response.ok) throw Error(data.error || '계산에 실패했습니다.');
      if (data.sourceId!==source.id || (inputVersion && data.inputVersion!==inputVersion) || data.question!==question.trim()) throw Error('선택한 질문의 결과를 확인할 수 없습니다.');
      setResult(data);
      // The agent panel offers this result as an attachment.
      window.dispatchEvent(new CustomEvent('madbi:current-result',{detail:data}));
    } catch (error) {if (!task.signal.aborted) setMessage(error.message);}
    finally {if (!task.signal.aborted) setBusy(false); active.current=null;}
  }
  return <div className="table-question">
    <form onSubmit={run}><label>{source.name || source.id}에 질문 <input value={question} disabled={busy} maxLength={512}
      placeholder="예: 전체 행 수를 알려줘" onChange={e=>{setQuestion(e.target.value);setResult(null);setMessage('');}}/></label>{' '}
      <button disabled={busy || !question.trim()}>{busy?'계산 중…':'계산하기'}</button></form>
    <small>로컬 SQL 계산 · AI 모델 미연결. 그룹별 합계·평균(높은 순·낮은 순), 전체 행 수, 열의 고유 값 수를 지원합니다. 조건은 질문 앞에 ‘열이름="값"인 행에서’를 붙이세요.</small>
    {message && <p role="status">{message}</p>}
    {result && <div data-execution-id={result.executionId}>
      {analysisId && <p>현재 결과 · 질문 ID {result.questionId} · 실행 ID {result.executionId}</p>}
      {result.filter && <p>행 선택 조건 · {result.filter.column} = {JSON.stringify(result.filter.value)}</p>}
      {result.kind==='group' && <><p>{result.calculation.groupColumn}별 {result.calculation.valueColumn} {result.calculation.operation==='mean'?'평균':'합계'} · {result.sort==='descending'?'내림차순':'오름차순'} · 단위 {result.calculation.unit ?? '미지정'} · {result.truncated?'처음 100개 그룹':result.rows.length+'개 그룹'}</p>
        </>}
      {result.kind==='group' && result.rows.length>0
        ? <GroupResultView key={result.executionId} result={result}/>
        : <ExecutionTable caption={result.label} columns={result.columns} rows={result.rows}/>}
      <ConditionEditor key={'condition-'+result.executionId} result={result} columns={source.columns} busy={busy}
        onRun={text=>{setQuestion(text);ask(text);}}/>
      {result.kind==='group' && <details><summary>계산 근거 보기</summary>
        <p>원본 {result.calculation.sourceRows}행 중 {result.calculation.includedRows}행 {result.calculation.operation==='mean'?'평균 계산':'합산'}. {result.filter && <>조건 불일치 {result.calculation.sourceRows-result.calculation.matchedRows}행 제외. </>}그룹 또는 값이 비어 있는 {(result.calculation.matchedRows ?? result.calculation.sourceRows)-result.calculation.includedRows}행 제외(앞뒤 공백 제거).</p>
        <p>표시값이 같으면 그룹 이름순으로 정렬합니다. 표와 CSV에는 같은 그룹이 같은 순서로 들어갑니다.</p>
         {result.calculation.operation==='mean' && <p>그룹 합계를 포함 행 수로 나누고 소수점 8자리로 반올림합니다. 정확히 중간이면 끝자리가 짝수가 되는 값을 사용합니다. 값이 없는 그룹은 NULL로 마지막에 표시하고 CSV에는 빈칸으로 저장합니다.</p>}
        <small>원본 {result.sourceId} · 입력판 {result.inputVersion} · 실행 {result.executionId}</small>
      </details>}
      <a download={'madbi-'+result.executionId+'.csv'} href={'/api/table-question/'+result.executionId}>결과 CSV 다운로드</a>
      {result.kind==='group' && ['sum','mean'].includes(result.calculation?.operation) &&
        analysisId && result.sourceId==='csv-'+analysisId && result.inputVersion===inputVersion && <>
          {' '}<a download={'madbi-'+result.executionId+'.madbi'}
            href={'/api/workbooks/export?'+new URLSearchParams({analysisId,executionId:result.executionId})}>
            이 실행을 워크북으로 저장</a>
          <small> 저장할 원본 열 · {Array.from(new Set([result.calculation.groupColumn, result.calculation.valueColumn,
            ...(result.filter ? [result.filter.column] : [])])).join(', ')}. 이 열은 원본의 모든 행을 포함합니다.</small>
        </>}
      <details><summary>코드 보기</summary><pre>{result.sql}</pre><small>?에는 {result.calculation?.operation==='mean' ? '그룹 열과 값 열을 전달했습니다. 빈 값은 평균의 분모에서 제외합니다.' : result.kind==='group' ? '빈 값을 제외한 그룹·금액 열을 전달했습니다.' : result.filter ? '행 선택 조건과 일치한 행을 전달했습니다.' : '선택한 표의 전체 행을 전달했습니다.'}</small>
        <ResultCode key={'code-'+result.executionId} result={result} analysisId={analysisId}/></details>
    </div>}
    {analysisId && <ProjectPins key={analysisId} analysisId={analysisId} current={result}/>}
  </div>;
}
