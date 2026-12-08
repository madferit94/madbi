'use client';

import { useEffect, useRef, useState } from 'react';
import { matchesPythonSummary, pythonColumnAttachment, pythonSummary, pythonSummaryMode, pythonSumOnly } from '../lib/python-column-summary.mjs';

export default function PythonColumnSummary({ columns, ready, savedExpression = pythonSummary, ...identity }) {
  const [column, setColumn] = useState('');
  const mode = pythonSummaryMode(savedExpression);
  return <section aria-label="Python 숫자 열 요약">
    <h3>Python 숫자 열 요약</h3>
    <p>저장식이 계산을 고릅니다. <code>{pythonSummary}</code>는 합계와 개수, <code>{pythonSumOnly}</code>는 합계만 계산합니다.</p>
    <p>식을 입력하고 저장한 뒤 열을 선택하세요.</p>
    {ready && mode && <>
      <label>요약할 열 <select value={column} onChange={event => setColumn(event.target.value)}>
        <option value="">열 선택</option>
        {columns.map((name, index) => <option key={index} value={index}>{index + 1}번 · {name}</option>)}
      </select></label>
      <p>현재 CSV에서 빈칸은 빼고 0은 포함합니다. 숫자가 아닌 값이 섞인 열은 계산하지 않습니다.</p>
      {column !== '' && <SummaryRun key={mode.operation + ":" + column} {...identity} mode={mode} columnIndex={Number(column)} columnName={columns[column]}/>}
    </>}
  </section>;
}

function SummaryRun({ url, analysisId, cellId, inputVersion, columnIndex, columnName, mode,
  selectedPythonResult, setSelectedPythonResult }) {
  const [state, setState] = useState(null);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  const showCount = mode.operation === 'summary';
  async function run() {
    if (active.current) return;
    const task = new AbortController();
    active.current = task;
    const key = { requestId: crypto.randomUUID(), analysisId, cellId, inputVersion, columnIndex,
      codeVersion: mode.codeVersion };
    setState({ status: 'running' });
    try {
      const response = await fetch(url, { method: 'POST', signal: task.signal, headers: {
        'x-madbi-python-request': key.requestId, 'x-madbi-python-input': inputVersion,
        'x-madbi-python-code': key.codeVersion, 'x-madbi-python-column': String(columnIndex),
      } });
      if (task.signal.aborted) return;
      if (response.status === 422) { setState({ error: '빈칸을 제외한 값은 숫자(정수나 일반 소수)여야 합니다.' }); return; }
      if (response.status === 409) { setState({ error: 'CSV나 저장된 코드가 바뀌었습니다. 다시 확인해 주세요.' }); return; }
      if (response.status === 429) { setState({ error: '다른 Python 실행이 끝난 뒤 다시 시도해 주세요.' }); return; }
      if (!response.ok) throw new Error('Summary unavailable');
      const result = await response.json();
      if (!matchesPythonSummary(key, columnName, result)) throw new Error('Summary mismatch');
      if (!task.signal.aborted) setState({ result });
    } catch {
      if (!task.signal.aborted) setState({ error: '이 셀의 Python 요약을 실행하지 못했습니다.' });
    } finally {
      if (active.current === task) active.current = null;
    }
  }

  const result = state?.result;
  const selectable = Boolean(pythonColumnAttachment(result));
  const selected = Boolean(selectable && selectedPythonResult?.executionId === result.executionId);
  useEffect(() => {
    if (!selectable) return;
    // Only the displayed execution can own or clear this selection.
    return () => setSelectedPythonResult(current => current?.executionId === result.executionId ? null : current);
  }, [result, selectable, setSelectedPythonResult]);
  const running = state?.status === 'running';
  return <>
    <button type="button" disabled={running} onClick={run}>선택 열 요약 실행</button>
    {running && <p role="status">실행 중…</p>}
    {state?.error && <p role="alert">{state.error}</p>}
    {result && <div data-execution-id={result.executionId} data-analysis-id={result.analysisId}
      data-cell-id={result.cellId} data-source-id={result.sourceId} data-input-version={result.inputVersion}
      data-column-index={result.columnIndex} data-column-name={result.columnName} data-code-version={result.codeVersion}>
      <table>
        <caption>{columnIndex + 1}번 · {columnName} · 로컬 Python 결과</caption>
        <thead><tr>{showCount && <th scope="col">숫자 개수</th>}<th scope="col">합계</th></tr></thead>
        <tbody><tr>{showCount && <td>{result.count}</td>}<td>{result.sum ?? '—'}</td></tr></tbody>
      </table>
      <p>합계 단위 · {result.unit ?? '미지정'}</p>
      <details>
        <summary>실행 정보</summary>
        <dl style={{ overflowWrap: 'anywhere' }}>
          <dt>실행 ID</dt><dd><code>{result.executionId}</code></dd>
          <dt>셀 ID</dt><dd><code>{result.cellId}</code></dd>
          <dt>CSV 입력판</dt><dd><code>{result.inputVersion}</code></dd>
          <dt>선택 열</dt><dd>{result.columnIndex + 1}번 · {result.columnName}</dd>
          <dt>코드 판본</dt><dd><code>{result.codeVersion}</code></dd>
        </dl>
      </details>
      {selectable && <button type="button" onClick={() => setSelectedPythonResult(selected ? null : result)}>
        {selected ? '협업 선택 해제' : '협업 결과로 선택'}
      </button>}
      {selected && <p role="status" aria-label="협업에 선택한 Python 실행" data-execution-id={result.executionId}>
        협업 결과로 선택됨 · 미전송
      </p>}
    </div>}
  </>;
}
