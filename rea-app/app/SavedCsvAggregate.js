'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { sha256 } from './PythonHelp';

import { AskAboutResult } from './OpenResultQuestion';
import { ExecutionTable } from './CollaborationResult';
import { resultAttachment } from '../lib/confirmed-result-question.mjs';

export function SavedCsvOutput({ result, cardExecutionId, selectCard }) {
  if (!result?.executionId) return null;
  const card = cardExecutionId === result.executionId;
  return <div data-execution-id={result.executionId}>
    <button type="button" onClick={() => selectCard(card ? null : result.executionId)}>
      {card ? '표로 보기' : '수치 카드로 보기'}
    </button>
    {card ? <figure style={{margin:'0.5rem 0', padding:'1rem', border:'1px solid currentColor'}}>
      <figcaption>{result.columns[0]}</figcaption>
      <strong style={{fontSize:'2rem', fontVariantNumeric:'tabular-nums'}}>{result.rows[0][0]}</strong>
    </figure> : <ExecutionTable columns={result.columns} rows={result.rows} caption="저장 SQL의 CSV 집계 결과"/>}
    <AskAboutResult result={result}/>
    <small>셀 {result.cellId} · 원본 {result.sourceId} · 입력판 {result.inputVersion} · 저장 코드판 {result.codeVersion} · 실행 {result.executionId}</small>
  </div>;
}

export default function SavedCsvAggregate({ registerGroupResult, analysisId, cellId, inputVersion, saved }) {
  const [result, setResult] = useState(null);
  const [cardExecutionId, selectCard] = useState(null);
  const active = useRef(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  useLayoutEffect(() => {
    if (result?.executionId && registerGroupResult) return registerGroupResult(result);
  }, [result, registerGroupResult]);
  async function run() {
    if (active.current) return;
    const task = new AbortController();
    active.current = task;
    selectCard(null);
    setResult({pending:true});
    try {
      const requestId = crypto.randomUUID();
      const codeVersion = await sha256(saved);
      if (task.signal.aborted) return;
      const response = await fetch('/api/analyses/' + analysisId + '/cells/' + cellId + '/saved-csv-aggregate', {
        method:'POST', signal:task.signal, headers:{'x-request-id':requestId, 'x-code-version':codeVersion, 'x-input-version':inputVersion},
      });
      const data = await response.json();
      if (task.signal.aborted) return;
      if (!response.ok) {
        setResult({error:data.error || '집계를 확인할 수 없습니다.'});
        return;
      }
      if (data.requestId !== requestId || data.analysisId !== analysisId || data.cellId !== cellId ||
          data.sourceId !== inputVersion || data.inputVersion !== inputVersion || data.codeVersion !== codeVersion ||
          typeof data.executionId !== 'string' || !data.executionId || !resultAttachment('sql', data)) throw Error();
      setResult(data);
    } catch { if (!task.signal.aborted) setResult({error:'실행 결과를 확인할 수 없습니다.'}); }
    finally { active.current = null; }
  }
  return <section aria-label="저장 SQL로 CSV 집계" style={{minHeight: 0}}>
    <button type="button" disabled={result?.pending || !saved.trim()} onClick={run}>저장 SQL로 CSV 집계</button>
    <details><summary>지원하는 집계 문법</summary>
    <p>현재 CSV에서 <code>SELECT COUNT(*) FROM csv</code> 또는 <code>SELECT COUNT(DISTINCT "열 이름") FROM csv</code>를 지원합니다.
      고유 값은 빈 문자열을 포함해 CSV 원문 그대로 구분합니다. 열 이름은 정확히 일치해야 합니다.</p>
    </details>
    {result?.pending && <p role="status">집계 중</p>}
    {result?.error && <p role="status">{result.error}</p>}
    <SavedCsvOutput result={result} cardExecutionId={cardExecutionId} selectCard={selectCard}/>
  </section>;
}
