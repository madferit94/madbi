'use client';

import {useState} from 'react';

// A table preview: the first and last few rows with the middle folded away.
// tail/total: for large sources, the real last rows and row count (rows is then only the stored head).
const EDGE = 5;
export default function DataGrid({ source, column, tail, total }) {
  const [open,setOpen] = useState(false);
  const indices = source.columns.map((_, i) => i).filter(i => !column || source.columns[i] === column);
  const rows = source.rows, count = total ?? rows.length;
  const fold = !open && count > EDGE * 2 + 2 && (tail ? tail.length > 0 : true);
  const head = fold ? rows.slice(0, EDGE) : rows;
  const last = fold ? (tail ?? rows.slice(-EDGE)) : (tail && rows.length < count ? tail : []);
  const hidden = count - head.length - last.length;
  const line = (row, key) => <tr key={key}>{indices.map(i => <td key={i}>{row[i]}</td>)}</tr>;
  return <div className="grid"><table aria-label={source.name}>
    <thead><tr>{indices.map(i => <th key={i} scope="col">{source.columns[i]}</th>)}</tr></thead>
    <tbody>
      {head.map((row, n) => line(row, n))}
      {hidden > 0 && <tr className="grid-gap"><td colSpan={indices.length}>
        … 가운데 {hidden.toLocaleString('ko-KR')}행 생략
        {fold && <> · <button type="button" className="link" onClick={()=>setOpen(true)}>{tail && rows.length < count ? `앞 ${rows.length.toLocaleString('ko-KR')}행 펼치기` : '모두 보기'}</button></>}
      </td></tr>}
      {last.map((row, n) => line(row, 't' + n))}
    </tbody>
  </table>
  {open && count > EDGE * 2 + 2 && <p className="grid-fold"><button type="button" className="link" onClick={()=>setOpen(false)}>처음·끝 {EDGE}행만 보기</button></p>}
  </div>;
}
