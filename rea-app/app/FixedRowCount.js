'use client';

import { ExecutionTable } from './CollaborationResult';
import { sha256 } from './PythonHelp';
import { matchesLocalSql } from '../lib/local-sql-result.mjs';
import { useLayoutEffect, useRef, useState } from 'react';

export default function FixedRowCount({ url, language, result, publish, currentSaved, analysisId, cellId, inputVersion, saved }) {
  const python = language === 'Python';
  const [busy, setBusy] = useState(false);
  const [localResult, setLocalResult] = useState(null);
  const sequence = useRef(0);
  const current = publish ? result : localResult;
  const record = current?.record;
  const validVersion = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const previousVersion = current?.status === 'success' && record?.resultKind === 'fixed-example' &&
    Boolean(record.analysisId && record.cellId) && record.analysisId === currentSaved?.analysisId &&
    record.cellId === currentSaved?.cellId && validVersion(record.codeVersion) &&
    validVersion(currentSaved?.codeVersion) && record.codeVersion !== currentSaved.codeVersion;
  const update = publish ?? setLocalResult;
  // Cleanup invalidates every completion from this mounted producer.
  useLayoutEffect(() => () => { sequence.current++; }, [url]);
  async function run() {
    const turn = ++sequence.current;
    const token = { turn };
    setBusy(true);
    update({ token, status: 'running' });
    try {
      const key = python ? null : {requestId: crypto.randomUUID(), analysisId, cellId, inputVersion,
        codeVersion: await sha256(saved)};
      const response = await fetch(url, { method: 'POST', headers: key ? {'x-local-sql-request': key.requestId} : {} });
      if (!response.ok) {
        if (python && response.status === 429 && sequence.current === turn) {
          update({ token, status: 'limited' });
          return;
        }
        throw new Error();
      }
      const { row_count, record, localSql } = await response.json();
      if (!Number.isSafeInteger(row_count) || row_count < 0) throw new Error();
      if (key && !matchesLocalSql(key, localSql, record, row_count)) throw new Error();
      if (sequence.current === turn) update({ token, status: 'success', count: row_count, record, localSql });
    } catch {
      if (sequence.current === turn) update({ token, status: 'failed' });
    } finally {
      if (sequence.current === turn) setBusy(false);
    }
  }
  return <section aria-label={language + ' 고정 예제'}>
    <p>읽기 전용 고정 예제 · <code>{python ? 'len(rows)' : 'SELECT COUNT(*)'}</code></p>
    <p>고정 예제는 현재 CSV에서 헤더를 제외한 데이터 행을 셉니다. 저장한 {language} 초안은 실행하지 않습니다.</p>
    {python && <p>이 Mac의 Python에서 실행하며 전문 에이전트를 호출하지 않습니다.</p>}
    <button disabled={busy} onClick={run}>{language} 고정 예제 · {busy ? '행 수 계산 중…' : '행 수 계산'}</button>
    {current?.status === 'success' && current.localSql && !python &&
      current.localSql.analysisId === analysisId && current.localSql.cellId === cellId && current.localSql.inputVersion === inputVersion &&
      <div><p>로컬 SQL 고정 예제 · AI 작성·검토·승인 미연결</p>
        <p>요청 {current.localSql.requestId} · 입력판 {inputVersion} · 계산 당시 저장 초안 {current.localSql.codeVersion}</p>
        {previousVersion && <p>이전 버전의 고정 예제 결과입니다.</p>}
        <ExecutionTable columns={current.localSql.columns} rows={current.localSql.rows}
          caption={`로컬 SQL 실행 ${current.localSql.executionId} · CSV 행 수`}/></div>}
    {current?.status === 'success' && python && <table><caption>{language} 고정 예제 결과 · CSV 데이터 행 수 (헤더 제외)
      <div>계산 당시 저장된 초안 버전 · {current.record?.codeVersion
        ? <code style={{ overflowWrap: 'anywhere' }}>{current.record.codeVersion}</code>
        : '확인할 수 없음'}</div>
      {previousVersion && <p>이전 버전의 고정 예제 결과입니다. 계산 당시의 저장 초안과 현재 저장 초안이 다릅니다.</p>}
    </caption><thead><tr><th scope="col">row_count</th></tr></thead>
      <tbody><tr><td>{current.count}</td></tr></tbody></table>}
    {current?.status === 'limited' && <p role="alert">Python 예제가 실행 중입니다. 잠시 후 다시 시도해 주세요.</p>}
    {current?.status === 'failed' && <p role="alert">{python ? 'Python 예제를 실행하지 못했습니다. 로컬 Python 실행기를 확인해 주세요.' : '행 수를 계산하지 못했습니다. 다시 시도해 주세요.'}</p>}
  </section>;
}
