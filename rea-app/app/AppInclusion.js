'use client';

import { useState } from 'react';

export default function AppInclusion({ cell, inclusionUrl, onPendingChange, children }) {
  const [membership, setMembership] = useState('idle');
  async function include() {
    setMembership('saving');
    onPendingChange?.(true);
    try {
      const response = await fetch(inclusionUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cell.id }) });
      setMembership(response.status === 204 ? 'included' : 'unknown');
    } catch {
      setMembership('unknown');
    } finally {
      onPendingChange?.(false);
    }
  }
  const included = cell.included || membership === 'included';
  return <>
    {children?.(included)}
    {!included && <button type="button" disabled={membership === 'saving'} onClick={include}>
      {membership === 'saving' ? '추가 확인 중…' : '앱에 추가'}
    </button>}
    <span role="status">{included ? '앱에 추가됨' : membership === 'unknown' ? '추가 여부를 확인하지 못했습니다' : ''}</span>
  </>;
}
