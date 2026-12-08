'use client';

import { useState } from 'react';

import { columnLabel, countColumn, displayValue } from '../lib/frequency';
export { columnLabel, countColumn } from '../lib/frequency';

function FrequencyChart({ groups, label }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="frequency-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '막대그래프 닫기' : '막대그래프 보기'}
    </button>
    {open && <FrequencyBars groups={groups} title={label + ' 값별 건수 그래프'}/>}
  </>;
}

export function FrequencyBars({ groups, title, caption = title }) {
  const maximum = groups[0][1];
  return <figure className="frequency-chart" aria-label={title}>
      <figcaption>{caption}</figcaption>
      <div className="frequency-scroll" tabIndex={0} role="region" aria-label={title + ' 막대 목록'}>
        <div className="frequency-line" aria-hidden="true">
          <span></span><div className="frequency-axis"><span>0</span><span>{maximum}</span></div><span>건수</span>
        </div>
        {groups.map(([value, count], index) => <div className="frequency-line" key={index}>
          <span className="frequency-label">{displayValue(value)}</span>
          <div className="frequency-track" aria-hidden="true">
            <div className="frequency-bar" style={{ width: (count / maximum) * 100 + '%' }}/>
          </div>
          <span className="frequency-count">{count}</span>
        </div>)}
      </div>
    </figure>;
}

export default function ColumnFrequency({ source, chartControls }) {
  const [column, setColumn] = useState('');
  const [groups, setGroups] = useState(null);


  return <section aria-label="값별 건수">
    <label>집계할 열 <select value={column} onChange={event => {
      setColumn(event.target.value);
      setGroups(null);
    }}>
      <option value="">열 선택</option>
      {source.columns.map((name, index) =>
        <option key={index} value={index}>{columnLabel(name, index)}</option>)}
    </select></label>
    <button type="button" disabled={column === '' || !source.rows.length} onClick={() => setGroups(countColumn(source.rows, column))}>값별 건수 보기</button>
    {!source.rows.length && <p>집계할 데이터 행이 없습니다.</p>}
    {groups && <table>
      <caption>{columnLabel(source.columns[Number(column)], Number(column))} 값별 건수</caption>
      <thead><tr><th scope="col">값</th><th scope="col">행 수</th></tr></thead>
      <tbody>{groups.map(([value, count], index) => <tr key={index}>
        <td style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{displayValue(value)}</td><td>{count}</td>
      </tr>)}</tbody>
    </table>}
    {groups?.length > 0 && <FrequencyChart groups={groups} label={columnLabel(source.columns[Number(column)], Number(column))}/>}
    {chartControls(column, Boolean(groups?.length))}
  </section>;
}
