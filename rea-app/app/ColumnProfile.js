'use client';

import {useState} from 'react';

// "열 요약": computed on open, over the whole source (not just the preview rows).
const fmt = v => v === null || v === undefined ? '—' : typeof v === 'number'
  ? (Math.abs(v) >= 1e6 || Number.isInteger(v) ? v.toLocaleString('ko-KR') : v.toLocaleString('ko-KR', {maximumFractionDigits: 2})) : String(v).slice(0, 24);
const NUM = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|DOUBLE|DECIMAL)/;
const KIND = t => NUM.test(t) ? '숫자' : /^(DATE|TIMESTAMP|TIME)/.test(t) ? '날짜·시간' : /^BOOL/.test(t) ? '참/거짓' : '글자';

export default function ColumnProfile({analysisId}) {
  const [state, setState] = useState(null);
  async function load() {
    if (state) return;
    setState({loading: true});
    try {
      const r = await fetch(`/api/analyses/${encodeURIComponent(analysisId)}/profile`, {cache: 'no-store'});
      const body = await r.json();
      setState(r.ok ? {columns: body.columns} : {error: body.error || '열 요약을 계산하지 못했습니다.'});
    } catch { setState({error: '열 요약을 계산하지 못했습니다.'}); }
  }
  const cols = state?.columns ?? [];
  const missing = cols.filter(c => c.nullPct > 0);
  return <details className="column-profile" onToggle={e => { if (e.currentTarget.open) load(); }}>
    <summary>열 요약 <small>종류 · 빈 값 · 고유값 · 범위 (전체 행 기준)</small></summary>
    {state?.loading && <p><small>계산 중…</small></p>}
    {state?.error && <p role="alert">{state.error}</p>}
    {cols.length > 0 && <>
      <p className="column-profile-note"><small>{missing.length
        ? `빈 값이 있는 열 ${missing.length}개: ${missing.slice(0, 4).map(c => `${c.name}(${fmt(c.nullPct)}%)`).join(', ')}${missing.length > 4 ? ' …' : ''} — 분석 요청에 처리 방법(제외·0으로 채우기 등)을 적어 주세요.`
        : '빈 값이 있는 열은 없습니다.'}</small></p>
      <div className="column-profile-scroll"><table>
        <thead><tr><th>열</th><th>종류</th><th>빈 값</th><th>고유값(약)</th><th>최소</th><th>최대</th><th>평균</th><th>중앙값</th></tr></thead>
        <tbody>{cols.map(c => <tr key={c.name}>
          <th scope="row">{c.name}</th><td title={c.type}>{KIND(c.type)}</td>
          <td className={c.nullPct > 0 ? 'is-warn' : undefined}>{c.nullPct === null ? '—' : fmt(c.nullPct) + '%'}</td>
          <td>{fmt(c.distinct)}</td><td>{fmt(c.min)}</td><td>{fmt(c.max)}</td>
          <td>{NUM.test(c.type) ? fmt(c.mean) : '—'}</td><td>{NUM.test(c.type) ? fmt(c.q50) : '—'}</td></tr>)}</tbody>
      </table></div>
    </>}
  </details>;
}
