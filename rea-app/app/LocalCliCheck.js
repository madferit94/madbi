'use client';

import { useState } from 'react';

const statusLabels = {
  executable: '실행 가능한 파일 있음',
  not_executable: '실행 가능한 일반 파일 없음',
  not_found: '지정 경로에 없음',
  unverified: '확인 보류 (링크 또는 접근 제한)',
};

export default function LocalCliCheck() {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    setBusy(true);
    setError('');
    setRows(null);
    try {
      const res = await fetch('/api/local-cli', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setRows(await res.json());
    } catch {
      setError('로컬 파일 점검에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="cli-check"><button disabled={busy} onClick={check}>
    {busy ? '확인 중…' : '이 Mac의 CLI 설치 확인'}
  </button><div aria-live="polite">{rows && <>
    <p>지정 경로의 파일 및 실행 권한만 확인했습니다. 인증 미확인 · 공급자 미연결 · 전문 세션 호출 0건</p>
    <ul>{rows.map(row => <li key={row.name}>{row.name} · {statusLabels[row.status]}</li>)}</ul>
  </>}{error && <p role="alert">{error}</p>}</div></div>;
}
