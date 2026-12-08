'use client';

export function StartAnalysisCell({onStart, disabled}) {
  return <details><summary>코드 셀로 시작</summary>
    <button type="button" disabled={disabled} onClick={()=>onStart('sql')}>SQL 셀로 분석 시작</button>{' '}
    <button type="button" disabled={disabled} onClick={()=>onStart('python')}>Python 셀로 분석 시작</button>
  </details>;
}

// The analysis already exists when this runs. Reuse the cell ID on retry
// so a lost response cannot leave two copies of the selected first cell.
export async function analysisDestination(analysisId, kind, cellIds) {
  const path = '/analysis/' + encodeURIComponent(analysisId);
  if (!kind) return path;
  const id = cellIds[kind] ??= crypto.randomUUID();
  const response = await fetch('/api/analyses/'+encodeURIComponent(analysisId)+'/cells',{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id,kind}),
  });
  if (!response.ok) throw Error('원본 분석은 저장됐습니다. 셀 열기를 다시 시도해 주세요.');
  const cell = await response.json();
  if (cell.id !== id || cell.kind !== kind) throw Error('생성한 셀을 확인하지 못했습니다.');
  return path+'#cell-'+id;
}
