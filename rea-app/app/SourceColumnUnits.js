'use client';

import { useEffect, useState } from 'react';

export default function SourceColumnUnits({ analysisId, source, version }) {
  const [rows, setRows] = useState(null);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const url = '/api/analyses/' + encodeURIComponent(analysisId) + '/column-units?' +
    new URLSearchParams({ source_id: source.id, input_version: version });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) throw new Error();
        const records = await res.json();
        if (!controller.signal.aborted) setRows(records);
      } catch {
        if (!controller.signal.aborted) setNotice('단위를 조회하지 못했습니다. 분석을 다시 열어 주세요.');
      }
    }
    load();
    return () => controller.abort();
  }, [url]);

  async function save() {
    setSaving(true);
    setNotice('');
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value_column_index: index, unit: draft }) });
      if (res.status === 409) {
        setRows(null);
        setNotice('원본 또는 입력판이 달라졌습니다. 분석을 다시 열어 주세요.');
        return;
      }
      if (!res.ok) throw new Error();
      const record = await res.json();
      setRows(previous => [...previous.filter(row => row.value_column_index !== index), record]);
      setDraft('');
      setNotice('단위를 저장했습니다.');
    } catch { setNotice('저장 여부를 확인하지 못했습니다. 분석을 다시 열어 확인해 주세요.'); }
    finally { setSaving(false); }
  }

  return <details><summary>원본 열 단위</summary>
    <p>원본 {source.id} · 입력판 <code style={{overflowWrap:'anywhere'}}>{version}</code></p>
    <label>대상 열 <select value={index} disabled={saving} onChange={e => {
      setIndex(Number(e.target.value)); setDraft(''); if (rows) setNotice('');
    }}>{source.columns.map((name, i) => <option key={i} value={i}>{i + 1}번 열 · {name}</option>)}</select></label>
    {rows && <p>저장된 단위 · {rows.find(row => row.value_column_index === index)?.unit ?? '미지정'}</p>}
    {rows === null && !notice && <p>단위 조회 중…</p>}
    <label>새 단위 <input value={draft} disabled={!rows || saving} onChange={e => setDraft(e.target.value)}/></label>
    <button type="button" disabled={!rows || saving || !draft.trim()} onClick={save}>단위 저장</button>
    {notice && <p role="status">{notice}</p>}
  </details>;
}
