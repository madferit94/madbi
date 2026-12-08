'use client';

import {useEffect,useRef,useState} from 'react';
import {ExecutionTable} from './CollaborationResult';
import {GroupSumChart} from './GroupSum';
import {sha256} from './PythonHelp';

const expression='100 * numerator / denominator';
export default function PythonGroupRatio({sql,cellId,saved,ready,url}) {
  const [result,setResult]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function run() {
    if (active.current || !ready || saved!==expression) return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setResult(null);setMessage('');
    try {
      const codeVersion=await sha256(saved),requestId=crypto.randomUUID();
      const response=await fetch(url+'/'+cellId+'/python-group-ratio',{method:'POST',signal:controller.signal,
        headers:{'x-madbi-python-code':codeVersion,'x-madbi-python-request':requestId,
          'x-madbi-python-input':sql.inputVersion,'x-madbi-sql-cell':sql.cellId,'x-madbi-sql-execution':sql.executionId}});
      if (response.status===409) throw Error('SQL 실행 또는 저장 판본이 바뀌었습니다. 다시 계산하고 선택하세요.');
      if (!response.ok) throw Error('Python 비율 결과를 확인하지 못했습니다.');
      const data=await response.json();
      const expected={requestId,cellId,codeVersion,analysisId:sql.analysisId,sourceId:sql.sourceId,
        inputVersion:sql.inputVersion,sqlCellId:sql.cellId,sqlExecutionId:sql.executionId,
        sqlCodeVersion:sql.codeVersion,resultKind:'trusted-python-group-ratio',unit:'%'};
      if (!Object.entries(expected).every(([k,v])=>data[k]===v) || !data.executionId ||
          !Array.isArray(data.rows) || data.rows.length!==sql.rows.length ||
          !data.rows.every((r,i)=>Array.isArray(r) && r.length===2 && r[0]===sql.rows[i][0] &&
            (r[1]===null || (typeof r[1]==='string' && /^-?\d+\.\d$/.test(r[1]))))) throw Error('선택한 SQL 실행과 비율 결과가 일치하지 않습니다.');
      if (!controller.signal.aborted) setResult({...data,columns:[sql.columns[0],'비율 (%)']});
    } catch(error) {if (!controller.signal.aborted) setMessage(error.message);}
    finally {if (!controller.signal.aborted) setBusy(false); active.current=null;}
  }
  return <section><h3>선택한 SQL 결과로 비율 계산</h3>
    <p>{sql.columns[1]} ÷ {sql.columns[2]} × 100 · SQL 실행 {sql.executionId}</p>
    {saved!==expression && <p>사용할 Python 셀에 <code>{expression}</code>을 입력하고 저장하세요.</p>}
    <button type="button" disabled={!ready || saved!==expression || busy} onClick={run}>Python 비율 계산</button>
    {message && <p role="status">{message}</p>}
    {result && <div data-execution-id={result.executionId}>
      <ExecutionTable caption="그룹별 비율 · 분모가 0이거나 합계가 없으면 NULL" rows={result.rows} columns={result.columns}/>
      {result.rows.length>0 && <GroupSumChart result={result} caption="그룹별 비율 (%)"/>}
    </div>}
  </section>;
}
