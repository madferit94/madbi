'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {readableCsv, skippedNote} from '../lib/csv-file.client';
import {openWorkbook, sheetToCsvFile} from '../lib/xlsx-read.client';
import {maxBytes, maxLargeBytes} from '../lib/csv-policy';
import Icon from './Icon';

function showValue(value) {
  if (value == null) return '값 없음';
  if (value === '') return '빈 문자열';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function CheckResult({result}) {
  const {missingColumns = [], typeChanges = [], typeNotes = [], duplicateRows = [], keyColumns = []} = result;
  const kind = t => /^(FLOAT|DOUBLE|DECIMAL)/.test(t) ? '소수' : '정수';
  return <div className="round-check" aria-label="사전 검사 결과">
    <strong>{result.ok ? '사전 검사 통과' : '사전 검사에서 문제가 발견됐습니다'}</strong>
    <span className="round-key">{keyColumns.length ? '행 키 · ' + keyColumns.join(', ') : '키 미지정 · 중복 검사 생략'}</span>
    {result.blockedReason && <p>{result.blockedReason}</p>}
    {typeNotes.length > 0 && <p>숫자 모양이 달라진 열 · <b>{typeNotes.map(t=>`${t.column}(${kind(t.before)} → ${kind(t.after)})`).join(', ')}</b> — 갱신은 됩니다. 합계·평균은 그대로지만, 정수끼리 나누어 몫만 쓰는 계산(//)은 결과가 달라질 수 있습니다.</p>}
    {missingColumns.length > 0 && <p>빠진 필수 열 · <b>{missingColumns.join(', ')}</b></p>}
    {typeChanges.length > 0 && <div className="round-types"><table>
      <caption>자료형이 달라진 열</caption>
      <thead><tr><th>열 이름</th><th>이전 자료형 · 예시 값</th><th>새 자료형 · 예시 값</th></tr></thead>
      <tbody>{typeChanges.map(change=><tr key={change.column}><th scope="row">{change.column}</th>
        <td>{change.before} · {showValue(change.beforeExample)}</td>
        <td>{change.after} · {showValue(change.afterExample)}</td></tr>)}</tbody>
    </table></div>}
    {duplicateRows.length > 0 && <div className="round-duplicates">
      <b>중복 키가 있는 행</b>
      <ul>{duplicateRows.slice(0, 5).map(({key, row}, i)=><li key={i}>
        키 <code>{showValue(key)}</code> · 예시 행 <code>{showValue(row)}</code>
      </li>)}</ul>
    </div>}
  </div>;
}

function postFile(url, file, signal) {
  return fetch(url, {
    method:'POST', signal, body:file,
    headers:{'x-csv-name':encodeURIComponent(file.name), ...(file.size > maxBytes ? {'x-csv-large':'1'} : {})},
  });
}

export default function RoundRefresh({analysisId, view, onFamily, onSettings}) {
  const router = useRouter();
  const input = useRef(null);
  const active = useRef(null);
  const [family, setFamily] = useState(null);
  const [familyError, setFamilyError] = useState('');
  const [selection, setSelection] = useState(null);
  const [result, setResult] = useState(null);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const base = '/api/analyses/' + encodeURIComponent(analysisId) + '/rounds';
  const [loadAttempt, setLoadAttempt] = useState(0);
  const reload = useCallback(()=>setLoadAttempt(n=>n+1),[]);

  useEffect(()=>{
    const req = new AbortController();
    async function load() {
      try {
        const res = await fetch(base,{cache:'no-store',signal:req.signal});
        const data = await res.json();
        if (!res.ok) throw Error(data.error);
        if (!req.signal.aborted) { setFamily(data); onFamily(data); setFamilyError(''); }
      } catch (e) {
        if (!req.signal.aborted) setFamilyError('회차 정보를 읽을 수 없습니다.');
      }
    }
    load();
    return ()=>req.abort();
  },[base,loadAttempt,onFamily]);

  useEffect(()=>{
    window.addEventListener('pageshow',reload);
    window.addEventListener('focus',reload);
    window.addEventListener('madbi:tables',reload);
    return ()=>{
      window.removeEventListener('pageshow',reload);
      window.removeEventListener('focus',reload);
      window.removeEventListener('madbi:tables',reload);
      active.current?.abort();
    };
  },[reload]);

  function reset() {
    active.current?.abort();
    active.current = null;
    setSelection(null); setResult(null); setError(''); setPhase('');
  }

  async function check(source, book = null, sheet = '', separator = null) {
    if (!source) return;
    active.current?.abort();
    const req = new AbortController();
    active.current = req;
    setSelection({source, book, sheet}); setResult(null); setError(''); setPhase('check');
    try {
      if (!/\.(csv|xlsx)$/i.test(source.name)) throw Error('CSV 또는 엑셀(.xlsx) 파일을 선택해 주세요.');
      let csv = source;
      if (/\.xlsx$/i.test(source.name)) {
        book = book ?? await openWorkbook(source);
        if (req.signal.aborted) return;
        sheet = sheet || book.sheets[0];
        setSelection({source, book, sheet});
        csv = await sheetToCsvFile(book, sheet, source.name);
      }
      if (csv.size > maxLargeBytes) throw Error('200MB 이하의 CSV를 선택해 주세요.');
      // An Excel sheet is already comma CSV; a CSV file that reads two ways lets the user pick, as on the start screen.
      const read = await readableCsv(csv, /\.xlsx$/i.test(source.name) ? ',' : separator), file = read.file;
      const pick = !/\.xlsx$/i.test(source.name) && read.options.length > 1 ? {options: read.options, used: read.used} : null;
      if (file.size > maxLargeBytes) throw Error('200MB 이하의 CSV를 선택해 주세요.');
      if (req.signal.aborted) return;
      const res = await postFile(base+'?mode=check',file,req.signal);
      const data = await res.json();
      if (req.signal.aborted) return;
      if (!res.ok && typeof data.ok !== 'boolean') throw Error(data.error || '사전 검사에 실패했습니다.');
      setSelection({source, book, sheet, file, pick, openQuoteLine: file.openQuoteLine ?? 0, skipped: skippedNote(file).trim()}); setResult(data);
    } catch (e) {
      if (!req.signal.aborted) setError(e.message || '파일을 검사할 수 없습니다.');
    } finally {
      if (active.current === req) { active.current = null; setPhase(''); }
    }
  }

  function destination(id) {
    return '/analysis/'+encodeURIComponent(id)+(['report','compare'].includes(view) ? '?view='+view : '');
  }

  async function create() {
    if (active.current || !selection?.file || !result?.ok || family?.blockedReason) return;
    const req = new AbortController();
    active.current = req; setError(''); setPhase('create');
    let opening = false;
    try {
      const res = await postFile(base+'?mode=create',selection.file,req.signal);
      const data = await res.json();
      if (req.signal.aborted) return;
      if (!res.ok || !data.id) {
        if (data.ok === false) setResult(data);
        throw Error(data.error || '새 회차를 만들지 못했습니다.');
      }
      router.push(destination(data.id));
      opening = true;
    } catch (e) {
      if (!req.signal.aborted) {
        setError(e instanceof TypeError ? '서버와 연결이 끊겼습니다. 이전 회차에서 다시 시도해 주세요.' : e.message || '새 회차를 만들지 못했습니다.');
      }
    } finally {
      if (!opening && active.current === req) { active.current = null; setPhase(''); }
    }
  }

  const current = family?.current;
  const rounds = family?.rounds ?? [];
  const parent = current?.parentId && rounds.find(r=>r.id === current.parentId);
  const newestChild = rounds.filter(r=>r.parentId === analysisId).sort((a,b)=>b.number-a.number)[0];
  const creating = phase === 'create';
  return <div className="round-refresh">
    <div className="round-toolbar">
      {current && <><span className="round-current">회차 {current.number}{parent && ' · 부모: 회차 '+parent.number}</span>
        {rounds.length > 1 && <select aria-label="회차 사이 이동" value={analysisId} disabled={creating}
          onChange={e=>router.push(destination(e.target.value))}>
          {rounds.map(r=><option key={r.id} value={r.id}>회차 {r.number}</option>)}</select>}
        {newestChild && <a href={destination(newestChild.id)}>새 회차 있음 → 열기</a>}</>}
      {familyError && <><span role="alert">{familyError}</span><button type="button" className="small" onClick={reload}>다시 불러오기</button></>}
      {current && <button type="button" className="small cmp-settings-button" onClick={onSettings}>행 키와 지표</button>}
      {['notebook','report'].includes(view) && <>
        <input className="visually-hidden" aria-hidden="true" tabIndex={-1} type="file" ref={input} accept=".csv,text/csv,.xlsx"
          onChange={event=>{ const file = event.target.files?.[0]; event.target.value = ''; if (file) check(file); }}/>
        <button type="button" className="small round-pick" disabled={!current || creating || !!family?.blockedReason}
          onClick={()=>input.current?.click()}>새 파일로 갱신</button></>}
    </div>
    {family?.blockedReason && ['notebook','report'].includes(view) && <p className="round-blocked">{family.blockedReason}</p>}
    {selection && ['notebook','report'].includes(view) && <div className="round-preview">
      <div className="round-file"><b>{selection.source.name}</b>
        <button className="small icon" type="button" aria-label="갱신 닫기" disabled={creating} onClick={reset}><Icon name="x"/></button></div>
      {selection.book && <label className="sheet-pick">갱신할 시트
        <select value={selection.sheet} disabled={creating} onChange={e=>check(selection.source,selection.book,e.target.value)}>
          {selection.book.sheets.map(name=><option key={name}>{name}</option>)}</select></label>}
      <div aria-live="polite">
        {phase === 'check' && <p>파일을 읽고 열과 행 키를 확인하고 있습니다.</p>}
        {selection.pick && <p className="separator-pick">이 파일은 두 가지로 읽을 수 있습니다 ·{' '}
          {selection.pick.options.map(([d, n])=><button key={d} type="button" className="small" disabled={creating || phase === 'check'} aria-pressed={selection.pick.used === d}
            onClick={()=>check(selection.source, selection.book, selection.sheet, d)}>{({',':'쉼표로', ';':'세미콜론으로', '\t':'탭으로', '|':'세로줄로'})[d]} 나누기({n}열){selection.pick.used === d ? ' · 지금' : ''}</button>)}</p>}
        {selection.skipped && <p>{selection.skipped}</p>}
        {selection.openQuoteLine > 0 && <p role="alert">{selection.openQuoteLine.toLocaleString('ko-KR')}번째 줄에서 연 따옴표가 닫히지 않아 그 뒤가 모두 한 칸으로 읽혔습니다. 파일을 확인해 주세요.</p>}
        {result && <CheckResult result={result}/>}
        {error && <p role="alert">{error}</p>}
        {creating && <p>새 원본으로 셀을 다시 계산하고 있습니다.</p>}
      </div>
      <button type="button" className="small primary" disabled={!!phase || !result?.ok || !!family?.blockedReason} onClick={create}>
        {creating ? '새 회차 만드는 중…' : '새 회차 만들기'}</button>
    </div>}
  </div>;
}
