'use client';

import { useEffect, useRef } from 'react';
import { consumeListFocus } from './listReturnFocus';
import { useAnalysisList } from './useAnalysisList';
import Link from 'next/link';

export default function SavedAnalyses() {
  const {items, error} = useAnalysisList('/api/analyses');

  const heading = useRef(null);

  useEffect(() => {
    if (consumeListFocus()) heading.current.focus();
  }, []);

  return <section className="saved-analyses" aria-label="저장된 로컬 분석">
    <h2 id="saved-analyses" ref={heading} tabIndex={-1}>저장된 로컬 분석</h2>
    {error ? <p role="alert">{error}</p>
      : items === null ? <p role="status">불러오는 중…</p>
      : items.length === 0 ? <p>저장된 로컬 분석이 없습니다.</p>
      : <ul>{items.map(({ id, source_id }) => <li key={id}>
        <Link href={'/analysis/' + id} prefetch={false}>분석 <code>{id}</code></Link>
        <span>원본 <code>{source_id}</code></span>
      </li>)}</ul>}
  </section>;
}
