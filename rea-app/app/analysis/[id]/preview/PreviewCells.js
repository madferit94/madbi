'use client';

import { FrequencyBars } from '../../../ColumnFrequency';
import { useState } from 'react';

function PreviewPivot({ cell, position }) {
  const [left, right] = cell.labels;
  const caption = left + ' × ' + right + ' — 조합별 행 수';
  if (!cell.groups) return <><h2>{caption}</h2><p>원본이 달라 조합표를 표시할 수 없습니다.</p></>;
  const region = '앱 미리보기 항목 ' + position + ', 조합표: 첫째 축 ' + left + ', 둘째 축 ' + right;
  const total = cell.groups.reduce((sum, group) => sum + group[2], 0);
  return <>
    <div className="pair-results" role="region" aria-label={region} tabIndex={0}>
      <table><caption>{caption}</caption>
        <thead><tr><th scope="col">{left}</th><th scope="col">{right}</th><th scope="col">행 수</th></tr></thead>
        <tbody>{cell.groups.map(([first, second, count], i) =>
          <tr key={i}><td>{first}</td><td>{second}</td><td>{count}</td></tr>)}</tbody>
      </table>
    </div>
    {cell.rowCount === 0 && <p>집계할 원본 행이 없습니다.</p>}
    <p>조합 건수 합계 {total} · 원본 행 수 {cell.rowCount}</p>
  </>;
}

export default function PreviewCells({ analysisId, initialCells }) {
  const [cells, setCells] = useState(initialCells);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function move(index, direction) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/analyses/' + analysisId + '/preview-order', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: cells.map(cell => cell.id), cellId: cells[index].id, direction }),
      });
      if (!response.ok) throw new Error();
      const neighbor = index + (direction === 'up' ? -1 : 1);
      const next = [...cells];
      [next[index], next[neighbor]] = [next[neighbor], next[index]];
      setCells(next);
    } catch {
      setError('순서를 저장하지 못했습니다. 미리보기를 다시 열어 확인해 주세요.');
    } finally {
      setBusy(false);
    }
  }
  return <>{cells.map((cell, i) => <div key={cell.id}>
    <article className="preview-cell">{cell.kind === 'text' && cell.content}
      {cell.kind === 'pivot' && <PreviewPivot cell={cell} position={i + 1}/>}
      {cell.kind === 'chart' && (
      cell.groups?.length ? <FrequencyBars groups={cell.groups} title={cell.title}/> :
      <><h2>{cell.title}</h2><p>{cell.groups ? '집계할 데이터 행이 없습니다.' : '원본이 달라 차트를 표시할 수 없습니다'}</p></>)}
    </article>
    <a href={'?cell=' + encodeURIComponent(cell.id)} aria-label={`${i + 1}번째 결과의 노트북 원본 셀로 이동`}>
      노트북 원본 셀로 이동
    </a>
    <div role="group" aria-label={`${i + 1}번째 셀 순서`}>
      <button disabled={busy || i === 0} onClick={() => move(i, 'up')}>위로</button>
      <button disabled={busy || i === cells.length - 1} onClick={() => move(i, 'down')}>아래로</button>
    </div>
  </div>)}{error && <p role="alert">{error}</p>}</>;
}
