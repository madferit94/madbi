'use client';

import { useEffect,useRef,useState } from 'react';
import { matchesPythonExample,pythonExample,pythonExampleVersion } from '../lib/python-cell-example.mjs';

export default function PythonCellExample({url,analysisId,cellId,inputVersion,ready}) {
  const [state,setState]=useState(null);
  const active=useRef(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function execute() {
    if (!ready || active.current) return;
    const task=new AbortController();
    active.current=task;
    const key={requestId:crypto.randomUUID(),analysisId,cellId,inputVersion,codeVersion:pythonExampleVersion};
    setState({status:'running'});
    try {
      const response=await fetch(url,{method:'POST',signal:task.signal,headers:{
        'x-madbi-python-request':key.requestId,
        'x-madbi-python-input':key.inputVersion,
        'x-madbi-python-code':key.codeVersion,
      }});
      if (task.signal.aborted) return;
      if (response.status===409) {setState({status:'stale'});return;}
      if (response.status===429) {setState({status:'busy'});return;}
      if (!response.ok) throw new Error();
      const result=await response.json();
      if (!matchesPythonExample(key,result)) throw new Error();
      if (!task.signal.aborted) setState({status:'complete',count:result.row_count});
    } catch {
      if (!task.signal.aborted) setState({status:'failed'});
    } finally {
      if (active.current===task) active.current=null;
    }
  }
  return <section aria-label="Python 고정 예제 실행">
    <p><code>{pythonExample}</code>를 입력하고 저장하면 실행할 수 있습니다.</p>
    <p>현재 CSV의 행 수만 읽습니다. Python 전문 에이전트 미연결.</p>
    <button type="button" disabled={!ready || state?.status==='running'} onClick={execute}>Python 고정 예제 실행</button>
    {state?.status==='running' && <p role="status">실행 중…</p>}
    {state?.status==='stale' && <p role="alert">입력이나 저장된 초안이 바뀌었습니다. 새로 확인한 뒤 실행하세요.</p>}
    {state?.status==='busy' && <p role="alert">실행 중인 예제가 있습니다. 끝난 뒤 다시 실행하세요.</p>}
    {state?.status==='failed' && <p role="alert">Python 고정 예제를 실행하지 못했습니다.</p>}
    {state?.status==='complete' && <table><caption>이 Python 셀의 로컬 고정 예제 결과</caption>
      <thead><tr><th scope="col">row_count</th></tr></thead><tbody><tr><td>{state.count}</td></tr></tbody></table>}
  </section>;
}
