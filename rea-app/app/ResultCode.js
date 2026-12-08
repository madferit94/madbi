'use client';

import {useState} from 'react';

const conditionPattern = /^(.+?)\s*=\s*"([^"]*)"인 행에서\s+(.+)$/u;

// Change only the row condition of a finished question and calculate again.
// Optional: the first analysis never needs it.
export function ConditionEditor({result, columns, busy, onRun}) {
  const base = conditionPattern.exec(result.question)?.[3] ?? result.question;
  const [column,setColumn] = useState(result.filter?.column ?? '');
  const [value,setValue] = useState(result.filter?.value ?? '');
  const names = Array.isArray(columns) ? columns.filter(name=>typeof name==='string' && name.trim()===name && name) : [];
  const next = column+'="'+value+'"인 행에서 '+base;
  const problem = !column ? '조건으로 쓸 열을 선택해 주세요.' : value.includes('"') ? '값에는 큰따옴표를 쓸 수 없습니다.'
    : next.length>512 ? '질문이 512자를 넘습니다.' : '';
  return <details><summary>행 조건을 바꿔 다시 계산</summary>
    <p><small>같은 집계({base})를 다른 행 조건으로 다시 계산합니다. 새 실행으로 기록되며 이전 결과와 고정한 결과는 그대로 남습니다.</small></p>
    <label>열 {names.length>0
      ? <select value={column} disabled={busy} onChange={event=>setColumn(event.target.value)}>
          <option value="">선택</option>{names.map(name=><option key={name}>{name}</option>)}</select>
      : <input value={column} disabled={busy} maxLength={120} onChange={event=>setColumn(event.target.value)}/>}</label>{' '}
    <label>값이 정확히 <input value={value} disabled={busy} maxLength={200} onChange={event=>setValue(event.target.value)}/></label>{' '}
    <button type="button" disabled={busy || !!problem} onClick={()=>onRun(next)}>이 조건으로 다시 계산</button>{' '}
    {result.filter && <button type="button" disabled={busy} onClick={()=>onRun(base)}>조건 없이 다시 계산</button>}
    {column && problem && <p role="status">{problem}</p>}
  </details>;
}

// The code this execution used, on request. SQL is the executed statement;
// the Python file recomputes the same result from the original CSV.
export function ResultCode({result, analysisId}) {
  const [shown,setShown] = useState(null);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const address = lang=>'/api/table-question/'+result.executionId+'/code?lang='+lang;
  const python = result.kind==='group' && ['sum','mean'].includes(result.calculation?.operation) &&
    analysisId && result.sourceId==='csv-'+analysisId;
  async function show(lang) {
    setBusy(lang);setError('');
    try {
      const response = await fetch(address(lang),{cache:'no-store'});
      if (!response.ok) throw Error((await response.json().catch(()=>null))?.error || '코드를 가져오지 못했습니다.');
      const expected = 'attachment; filename="madbi-'+result.executionId+(lang==='sql' ? '.sql"' : '.py"');
      if (response.headers.get('Content-Disposition')!==expected) throw Error('이 실행의 코드인지 확인하지 못했습니다.');
      setShown({lang,text:await response.text(),reproduced:response.headers.get('X-MadBI-Reproduced-Result-SHA256')});
    } catch (failure) {setShown(null);setError(failure.message);}
    finally {setBusy('');}
  }
  return <div data-result-code={result.executionId}>
    <p><small>SQL 파일은 이 실행이 실제로 실행한 문장과 그 앞뒤 단계의 설명입니다(DuckDB 방언, 이 파일만으로는 실행되지 않음).
      {python ? ' Python 파일은 원본 CSV에서 같은 결과를 다시 계산하는 재현 스크립트입니다(Python 3 표준 라이브러리만 사용). 내보낼 때 이 Mac에서 같은 원본으로 실행해 결과 CSV와 일치한 경우에만 제공합니다.'
        : ' Python 재현 스크립트는 저장한 CSV의 그룹별 합계·평균 실행에만 제공합니다.'}</small></p>
    <button type="button" disabled={!!busy} onClick={()=>show('sql')}>{busy==='sql'?'가져오는 중…':'SQL 파일 내용 보기'}</button>{' '}
    {python && <button type="button" disabled={!!busy} onClick={()=>show('python')}>{busy==='python'?'실행해 확인하는 중…':'Python 재현 스크립트 보기'}</button>}
    {<>{' '}<a download={'madbi-'+result.executionId+'.sql'} href={address('sql')}>SQL 내려받기</a>
      {python && <>{' '}<a download={'madbi-'+result.executionId+'.py'} href={address('python')}>Python 내려받기</a></>}</>}
    {error && <p role="status">{error}</p>}
    {shown && <>
      <p><small>{shown.lang==='sql' ? 'madbi-'+result.executionId+'.sql'
        : 'madbi-'+result.executionId+'.py · 방금 같은 원본으로 실행해 결과 CSV와 일치 확인(결과 SHA-256 '+shown.reproduced+') · 사용법: python3 이_파일.py 원본.csv'}</small></p>
      <pre>{shown.text}</pre>
    </>}
  </div>;
}
