'use client';

import { useEffect, useRef, useState } from 'react';
import { consumeListFocus } from './listReturnFocus';
import Link from 'next/link';

export default function SavedAnalyses() {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);

  const heading = useRef(null);

  useEffect(() => {
    if (consumeListFocus()) heading.current.focus();
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/analyses', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!controller.signal.aborted) setItems(rows);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    load();
    return () => controller.abort();
  }, []);

  return <section className="saved-analyses" aria-label="저장된 로컬 분석">
    <h2 id="saved-analyses" ref={heading} tabIndex={-1}>저장된 로컬 분석</h2>
    {failed ? <p role="alert">분석 목록을 불러오지 못했습니다.</p>
      : items === null ? <p role="status">불러오는 중…</p>
      : items.length === 0 ? <p>저장된 로컬 분석이 없습니다.</p>
      : <ul>{items.map(({ id, source_id }) => <li key={id}>
        <Link href={'/analysis/' + id} prefetch={false}>분석 <code>{id}</code></Link>
        <span>원본 <code>{source_id}</code></span>
      </li>)}</ul>}
  </section>;
}
