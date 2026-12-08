'use client';

import { useState } from 'react';
import { runSavedSelect } from '../lib/synthetic-sql.mjs';
import { sha256 } from './PythonHelp';

export default function SavedSqlExample({ cellId, saved, ready }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      setResult(await runSavedSelect(cellId, saved, sha256));
    } catch {
      setResult({ error: '저장 버전을 확인할 수 없어 실행을 보류했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="저장한 SQL 합성 실행">
    <h3>저장한 SQL 실행</h3>
    <p>합성 표 sample의 qty 값은 2, 5, 4입니다. SELECT qty, SUM(qty), COUNT(*) 중 하나를 FROM sample과 함께 사용하세요.</p>
    <button type="button" disabled={!ready || busy || !saved.trim()} onClick={run}>저장본 실행</button>
    {!ready && <p>편집 내용을 저장한 뒤 실행할 수 있습니다.</p>}
    {result && ready && <div aria-live="polite">
      {result.version && <p>셀 <code>{result.cellId}</code> · 실행한 저장 버전 <code>{result.version}</code></p>}
      {result.error ? <p role="alert">{result.error}</p> :
        <table><caption>저장본 실행 결과 · 합성 표 sample</caption>
          <thead><tr><th scope="col">{result.column}</th></tr></thead>
          <tbody>{result.values.map((value, i) => <tr key={i}><td>{value}</td></tr>)}</tbody>
        </table>}
    </div>}
  </section>;
}
