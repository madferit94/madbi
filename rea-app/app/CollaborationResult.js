'use client';

import { useState } from 'react';
import { sha256 } from './PythonHelp';

export default function CollaborationResult({analysisId, cellId, inputVersion, saved}) {
  const [requestId,setRequestId] = useState('');
  return <section aria-label="협업 실행 결과">
    <label>협업 요청 ID <input value={requestId} onChange={e => setRequestId(e.target.value)}/></label>
    <ResultLookup key={requestId} {...{analysisId,cellId,inputVersion,saved}} requestId={requestId.trim()}/>
  </section>;
}

function ResultLookup({analysisId, cellId, inputVersion, saved, requestId}) {
  const [result,setResult] = useState(null);
  async function lookup() {
    setResult({status:'loading'});
    try {
      const key = {analysisId,cellId,inputVersion,requestId,codeVersion:await sha256(saved)};
      const query = new URLSearchParams({requestId,inputVersion,codeVersion:key.codeVersion});
      const res = await fetch('/api/analyses/'+analysisId+'/cells/'+cellId+'/collaboration-result?'+query,
        {cache:'no-store'});
      if (!res.ok) throw Error();
      const data = await res.json();
      if (data.status === 'ready' && !Object.keys(key).every(k => key[k] === data[k])) throw Error();
      setResult(data);
    } catch {
      setResult({status:'hold'});
    }
  }
  return <>
    <button disabled={!requestId || result?.status === 'loading'} onClick={lookup}>저장된 셀의 협업 결과 확인</button>
    <CollaborationResultView result={result}/>
  </>;
}

export function CollaborationResultView({result}) {
  return <>
    {result?.status === 'loading' && <p role="status">조회 중…</p>}
    {result?.status === 'hold' && <p role="status">{result.reason === 'unconfigured'
      ? '보류 · 협업 실행 기록 공급자가 연결되지 않았습니다.'
      : '보류 · 이 요청과 셀 판본에 일치하는 승인·검토·실행 결과를 확인하지 못했습니다.'}</p>}
    {result?.status === 'ready' && <div><p>요청 {result.requestId} · 요청자 {result.requesterId} · 승인 {result.approvalId}</p>
      <p>작성 {result.author.providerId} / {result.author.modelId} · 검토 {result.reviewer.providerId} / {result.reviewer.modelId}</p>
      <ExecutionTable columns={result.columns} rows={result.rows}
        caption={`협업 실행 ${result.executionId} · ${result.rows.length}행`}/></div>}
  </>;
}

export function ExecutionTable({columns, rows, caption}) {
  return <table><caption>{caption}</caption>
        <thead><tr>{columns.map((col,i) => <th key={i}>{col}</th>)}</tr></thead>
        <tbody>{rows.map((row,i) => <tr key={i}>{row.map((value,j) =>
          <td key={j}>{value === null ? 'NULL' : String(value)}</td>)}</tr>)}</tbody></table>;
}
