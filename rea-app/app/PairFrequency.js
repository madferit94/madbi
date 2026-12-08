'use client';

import { useMemo, useState } from 'react';

import { columnLabel } from './ColumnFrequency';
import { matchesSettings } from '../lib/chart-settings';

import { countPairs, formatValue } from '../lib/pair-counts';
import AppInclusion from './AppInclusion';
import ResultTitle from './ResultTitle';

export default function PairFrequency({ source, pivotControls }) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [groups, setGroups] = useState(null);
  const labels = source.columns.map((name, i) => (i + 1) + '열 · ' + (name || '(이름 없음)'));
  const same = first !== '' && first === second;
  const empty = source.rows.length === 0;

  function selector(title, value, setColumn) {
    return <label>{title} <select value={value} onChange={event => {
      setColumn(event.target.value);
      setGroups(null);
    }}>
      <option value="">열 선택</option>
      {labels.map((label, i) => <option key={i} value={i}>{label}</option>)}
    </select></label>;
  }

  return <section className="pair-frequency" aria-label="두 열 조합별 행 수">
    <h2>두 열 조합별 행 수</h2>
    <div className="pair-controls">
      {selector('첫 번째 열', first, setFirst)}
      {selector('두 번째 열', second, setSecond)}
      <button type="button" disabled={empty || first === '' || second === '' || same}
        onClick={() => setGroups(countPairs(source.rows, first, second))}>조합별 행 수 보기</button>
    </div>
    {same && <p>서로 다른 두 열을 선택해 주세요.</p>}
    {labels.length < 2 && <p>서로 다른 두 열이 필요합니다.</p>}
    {empty && <p>집계할 데이터 행이 없습니다.</p>}
    {groups && <PairTable groups={groups} leftLabel={labels[first]} rightLabel={labels[second]}
      rowCount={source.rows.length} region="조합별 행 수 결과"/>}
    {pivotControls(first, second, Boolean(groups?.length))}
  </section>;
}


export function PairTable({ groups, leftLabel, rightLabel, region, rowCount }) {
  return <>
      <div className="pair-results" role="region" aria-label={region} tabIndex={0}>
        <table>
          <caption>{leftLabel} × {rightLabel} 조합별 행 수</caption>
          <thead><tr><th scope="col">{leftLabel}</th><th scope="col">{rightLabel}</th><th scope="col">행 수</th></tr></thead>
          <tbody>{groups.map(({ left, right, count }, i) => <tr key={i}>
            <td>{formatValue(left)}</td><td>{formatValue(right)}</td><td>{count}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>조합 건수 합계 {groups.reduce((sum, group) => sum + group.count, 0)} · 원본 데이터 행 수 {rowCount}</p>
  </>;
}

export function PivotCell({ cell, number, source, version, inclusionUrl, onPendingChange }) {
  const [left, right] = cell.settings.axes;
  const leftLabel = columnLabel(left.name, left.column);
  const rightLabel = columnLabel(right.name, right.column);
  const title = '조합표 셀 ' + number + ' · ' + leftLabel + ' × ' + rightLabel;
  const matches = cell.sourceMatches && matchesSettings('pivot', cell.settings, source, version);
  const groups = useMemo(() => matches ? countPairs(source.rows, left.column, right.column) : [],
    [matches, source.rows, left.column, right.column]);
  return <section className="pair-frequency">
    <AppInclusion cell={cell} inclusionUrl={inclusionUrl} onPendingChange={onPendingChange}>{included => <>
      <h3><ResultTitle cellId={cell.id} included={included}>{title}</ResultTitle></h3>
      {matches ? <PairTable groups={groups} leftLabel={leftLabel} rightLabel={rightLabel}
        rowCount={source.rows.length} region={title}/> : <p>원본이 달라 조합표를 표시할 수 없습니다.</p>}
    </>}</AppInclusion>
  </section>;
}
