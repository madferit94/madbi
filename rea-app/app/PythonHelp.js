'use client';

import LocalCliCheck from './LocalCliCheck';
import { useEffect, useRef, useState } from 'react';

export async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function SavedPythonSample({ url, ready, savedDraft }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const version = await sha256(savedDraft);
      const endpoint = new URL('python-sample', new URL(url, window.location.origin));
      const response = await fetch(endpoint, { method: 'POST', headers: { 'x-code-version': version } });
      if (response.status === 412) throw new Error('서버 저장본이 달라졌습니다. 셀을 다시 열어 주세요.');
      if (response.status === 429) throw new Error('Python 실행기가 사용 중입니다. 잠시 후 다시 실행해 주세요.');
      if (!response.ok) throw new Error('로컬 Python 실행기를 확인해 주세요.');
      const receipt = await response.json();
      if (receipt.version !== version || url.split('/').at(-2) !== receipt.cellId) throw new Error('실행 결과의 셀 또는 버전이 다릅니다.');
      setResult(receipt);
    } catch (error) {
      setResult({ error: error.message });
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="저장한 Python 합성 실행">
    <h3>저장한 Python 실행</h3>
    <p>합성 입력 qty = (2, 5, 4). sum(qty), len(qty), 정수와 덧셈·뺄셈을 사용할 수 있습니다.</p>
    <button type="button" disabled={!ready || busy} onClick={run}>Python 저장본 실행</button>
    {!ready && <p>실행할 식을 입력하고 저장해 주세요.</p>}
    {ready && result && <div aria-live="polite">
      {result.version && <p>셀 <code>{result.cellId}</code> · 실행한 저장 버전 <code>{result.version}</code></p>}
      {result.error ? <p role="alert">{result.error}</p> : <p>합성 실행 결과 <output>{result.value}</output></p>}
    </div>}
  </section>;
}

function HelpPreview({ savedDraft, prompt, selected, pending, changeCheck }) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(null);
  useEffect(() => {
    let active = true;
    if (open && selected) sha256(savedDraft).then(hash => { if (active) setVersion(hash); });
    return () => { active = false; };
  }, [open, savedDraft, selected?.id]);
  const matches = selected && version && selected.draft_version === version && selected.prompt === prompt;
  return <div>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '미리보기 닫기' : '제공 후보 미리보기'}
    </button>
    {open && <section aria-label="도움 요청 제공 후보">
      <p>이 화면에서만 확인합니다. 공급자 미연결 · 미전송 · 전송 동의 미완료</p>
      <p>이 탭에서 마지막으로 저장을 확인한 Python 초안</p>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{savedDraft}</pre>
      <p>질문</p>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{prompt}</pre>
      {selected && <div>
        <p>대상 요청 ID <code>{selected.id}</code></p>
        {matches ? <>
          <p>로컬 입력 확인은 저장 초안과 질문을 직접 검토했다는 표시입니다. 전송 동의나 발송 권한을 부여하지 않습니다.</p>
          {selected.checked_at ? <p>이 요청의 입력 확인 완료 · {selected.checked_at}</p>
            : <button type="button" disabled={pending} onClick={() => changeCheck(selected.id, 'check', version)}>입력 확인</button>}
        </> : version && <p>{selected.draft_version == null
          ? '비교 불가(버전 미상) · 요청 당시 초안 버전이 없어 입력을 확인할 수 없습니다.'
          : '초안 버전 다름 · 요청 당시 초안과 현재 저장 초안이 달라 입력을 확인할 수 없습니다.'}</p>}
      </div>}
    </section>}
  </div>;
}

export default function PythonHelp({ url, ready, savedDraft }) {
  const [records, setRecords] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const selected = records?.find(row => row.id === selectedId);

  async function changeCheck(id, action, version) {
    setPending(true);
    setError('');
    try {
      const body = action === 'check' ? { id, action, version, questionHash: await sha256(prompt) } : { id, action };
      const res = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error();
      const row = await res.json();
      setRecords(previous => previous.map(item => item.id === row.id ? row : item));
    } catch {
      setError('입력 확인 상태를 변경하지 못했습니다. 새로고침 후 요청과 초안을 확인해 주세요.');
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) throw new Error();
        setRecords(await res.json());
      } catch {
        if (!controller.signal.aborted) setError('기록을 불러오지 못했습니다. 분석을 다시 열어 주세요.');
      }
    }
    load();
    return () => controller.abort();
  }, [url]);

  async function store() {
    setPending(true);
    setError('');
    attempt.current ??= crypto.randomUUID();
    try {
      const expectedVersion = await sha256(savedDraft);
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: attempt.current, prompt, expectedVersion }),
      });
      if (res.status === 412) {
        setError('저장된 초안이 달라졌습니다. 새로고침한 뒤 초안을 확인해 주세요.');
        return;
      }
      if (!res.ok) throw new Error();
      const row = await res.json();
      setRecords(previous => previous.some(item => item.id === row.id) ? previous : [...previous, row]);
      setPrompt('');
      setSelectedId(null);
      attempt.current = null;
    } catch {
      setError('요청을 기록하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  }

  return <><SavedPythonSample key={savedDraft} url={url} ready={ready} savedDraft={savedDraft}/>
    <details data-return-dirty={(prompt !== '' && selectedId === null) || undefined}
    data-return-pending={pending || undefined}><summary>Python 코드 도움 요청</summary>
    <p>공급자 미연결 · 요청은 이 기기에만 기록됩니다.</p>
    <LocalCliCheck/>
    <label>요청 내용<textarea rows={2} value={prompt} disabled={pending}
      onChange={event => { attempt.current = null; setSelectedId(null); setPrompt(event.target.value); }}/></label>
    {!ready && <p>Python 초안을 먼저 저장해 주세요.</p>}
    {ready && prompt.trim() && <HelpPreview key={JSON.stringify([selectedId, prompt])} savedDraft={savedDraft} prompt={prompt} selected={selected} pending={pending} changeCheck={changeCheck}/>}
    <button disabled={!ready || !records || pending || !prompt.trim()} onClick={store}>로컬 요청 기록</button>
    {error && <p role="alert">{error}</p>}
    {records?.length > 0 && <ul>{records.map(row => <li key={row.id}>
      <p>요청 ID <code>{row.id}</code></p>
      <p>요청 당시 초안 버전 <code style={{overflowWrap: 'anywhere'}}>{row.draft_version ?? '미상'}</code></p>
      <strong>미전송 · 공급자 미연결</strong><p style={{whiteSpace: 'pre-wrap'}}>{row.prompt}</p>
      <button type="button" disabled={pending} onClick={() => {
        attempt.current = null; setSelectedId(row.id); setPrompt(row.prompt);
      }}>이 요청의 입력 검토</button>
      {row.checked_at && <div>
        <p>이 요청의 입력 확인 기록 · 저장 초안과 질문 · {row.checked_at}</p>
        <button type="button" disabled={pending} onClick={() => changeCheck(row.id, 'withdraw')}>입력 확인 철회</button>
      </div>}
    </li>)}</ul>}
  </details></>;
}
