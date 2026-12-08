'use client';

import {useEffect, useRef, useState} from 'react';
import Icon from './Icon';

// Filters on the source that every cell is computed under (the dashboard's
// common filter). Choosing values saves them and re-runs all cells without the
// agent. compact: a one-line notice for the notebook, with a way to clear.
const json = async (url, init) => { const r = await fetch(url,{cache:'no-store',...init}); const b = await r.json().catch(()=>null);
  if (!r.ok) throw Error(b?.error || '요청을 처리하지 못했습니다.'); return b; };
const shown = v => v === null ? '(빈 값)' : v;
export const filterText = filters => filters.map(f=>`${f.column}: ${f.values.map(shown).join(', ')}`).join(' · ');

export default function SourceFilters({analysisId, onRecomputed, onFilters, compact}) {
  const [filters,setFilters] = useState([]);
  const [columns,setColumns] = useState([]);
  const [editing,setEditing] = useState(null);       // {column, values:[{value,count}], more, picked:Set}
  const [state,setState] = useState({busy:false, message:''});
  const sequence = useRef(0);
  useEffect(()=>{ json(`/api/analyses/${analysisId}/filters`).then(d=>{ setFilters(d.filters); setColumns(d.columns); onFilters?.(d.filters); }).catch(()=>{}); },[analysisId]);
  async function apply(next) {
    const mine = ++sequence.current;
    setState({busy:true, message:'다시 계산 중…'});
    try {
      const saved = await json(`/api/analyses/${analysisId}/filters`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
      const r = await json(`/api/analyses/${analysisId}/ai-runs/recompute`,{method:'POST'});
      if (mine !== sequence.current) return;
      setFilters(saved); onFilters?.(saved); onRecomputed?.(r.runs);
      const failed = r.summary.filter(x=>!x.ok).length;
      setState({busy:false, message:`${r.summary.length}개 셀 다시 계산함${failed ? ` · 실패 ${failed}개` : ''}`});
    } catch (failure) { if (mine === sequence.current) setState({busy:false, message:failure.message}); }
  }
  async function open(column) {
    if (!column) return setEditing(null);
    try {
      const d = await json(`/api/analyses/${analysisId}/filters?column=${encodeURIComponent(column)}`);
      const current = filters.find(f=>f.column === column);
      setEditing({column, values:d.values, more:d.more, picked:new Set(current ? current.values : [])});
    } catch (failure) { setState({busy:false, message:failure.message}); }
  }
  function commit() {
    const values = editing.values.map(v=>v.value).filter(v=>editing.picked.has(v));
    const rest = filters.filter(f=>f.column !== editing.column);
    setEditing(null);
    apply(values.length ? [...rest, {column:editing.column, values}] : rest);
  }
  if (compact) return filters.length === 0 ? null : <div className="filter-notice" role="status">
    <b>원본 필터 적용 중</b> <span>{filterText(filters)}</span>
    <small>모든 셀이 이 조건에 맞는 행만으로 계산됩니다. 대시보드에서 바꿀 수 있습니다.</small>
    <button type="button" className="small" disabled={state.busy} onClick={()=>apply([])}>{state.busy ? '다시 계산 중…' : '필터 해제'}</button>
    {state.message && !state.busy && <small>{state.message}</small>}</div>;
  const free = columns.filter(c=>!filters.some(f=>f.column === c));
  return <section className="dash-filters dash-live-wrap" aria-label="필터">
    <div className="dash-live"><b className="dash-filter-title">필터</b>
      {filters.map(f=><span key={f.column} className="filter-chip">
        <button type="button" className="link" disabled={state.busy} title="값 다시 고르기" onClick={()=>open(f.column)}>{f.column}: {f.values.map(shown).join(', ')}</button>
        <button type="button" className="link" disabled={state.busy} aria-label={'필터 삭제: '+f.column} onClick={()=>apply(filters.filter(x=>x.column !== f.column))}><Icon name="x" size={14}/></button></span>)}
      {filters.length > 0 && <button type="button" className="small" disabled={state.busy} onClick={()=>{ setEditing(null); apply([]); }}>필터 해제</button>}
      {free.length > 0 && filters.length < 8 && <select value="" aria-label="필터 추가" disabled={state.busy} onChange={e=>open(e.target.value)}>
        <option value="">+ 필터 추가…</option>{free.map(c=><option key={c}>{c}</option>)}</select>}
      <small role="status">{state.message || (filters.length ? '아래 셀 결과 카드와 노트북의 모든 셀이 이 조건으로 계산됩니다(지난 회차 대비 카드는 원본 전체 기준).' : '열을 골라 값을 선택하면 셀 결과 카드가 그 조건으로 다시 계산됩니다.')}</small>
    </div>
    {editing && <div className="filter-editor" role="group" aria-label={editing.column + ' 값 선택'}>
      <b>{editing.column}</b>
      <div className="filter-values">{editing.values.map(v=><label key={String(v.value)} className="tool-check"><input type="checkbox" checked={editing.picked.has(v.value)}
        onChange={e=>{ const picked = new Set(editing.picked); e.target.checked ? picked.add(v.value) : picked.delete(v.value); setEditing({...editing, picked}); }}/>
        {shown(v.value)} <small>{v.count.toLocaleString('ko-KR')}행</small></label>)}</div>
      {editing.more && <small>값이 많아 행 수가 많은 순으로 200개만 표시했습니다.</small>}
      <div className="filter-actions"><button type="button" className="small primary-ghost" disabled={editing.picked.size > 100} onClick={commit}>{editing.picked.size ? `${editing.picked.size}개 값으로 적용` : '이 열 필터 없애기'}</button>
        <button type="button" className="small" onClick={()=>setEditing(null)}>취소</button>
        {editing.picked.size > 100 && <small role="alert">한 열에서 100개까지 고를 수 있습니다.</small>}</div>
    </div>}
    {filters.length > 0 && <p className="dash-inputs-note">필터 · {filterText(filters)}</p>}
  </section>;
}
