'use client';

import {useState} from 'react';
import Icon from './Icon';
import {AGGS, CALC_OPS, RULE_OPS, TONES, emptyView, isEmptyView} from '../lib/table-view.mjs';
import {DECIMAL_CHOICES, NUMBER_KINDS, specLabel} from '../lib/number-format.mjs';

// Under a cell's result table: calculated columns, pivot, hidden columns,
// conditional formatting and a totals row. Each change is saved with the cell
// (no agent call, the cell's result itself is not changed).
const opSign = {'+':'+', '-':'−', '*':'×', '/':'÷', '%':'÷ (%)'};
const aggName = Object.fromEntries(AGGS), toneName = Object.fromEntries(TONES);

export default function TableTools({analysisId, run, shown, onUpdate}) {
  const view = {...emptyView(), ...run.tableView};   // views saved before number formats have none
  const [number,setNumber] = useState({column:'', kind:'plain', decimals:'auto'});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [calc,setCalc] = useState({name:'', left:'', op:'/', right:'', number:''});
  const [format,setFormat] = useState({column:'*', kind:'scale', op:'>=', value:'', tone:'green'});
  const source = [...run.result.columns, ...view.calcs.map(c=>c.name).filter(n=>!run.result.columns.includes(n))];
  const numericSource = source.filter(name=>{ const i = run.result.columns.indexOf(name);
    return i < 0 || run.result.rows.some(r=>typeof r[i] === 'number'); });
  async function save(next) {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/analyses/${analysisId}/ai-runs/${run.id}/table`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({view:next})});
      const body = await response.json().catch(()=>null);
      if (!response.ok) throw Error(body?.error || '저장하지 못했습니다.');
      onUpdate(body);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const applied = [view.pivot && '피벗', view.calcs.length && `계산 열 ${view.calcs.length}`, view.formats.length && `서식 ${view.formats.length}`,
    view.hidden.length && `숨긴 열 ${view.hidden.length}`, view.numbers.length && `숫자 형식 ${view.numbers.length}`, view.totals && '합계'].filter(Boolean);
  function addNumber() {
    if (!number.column) return setError('형식을 정할 열을 골라 주세요.');
    save({...view, numbers:[...view.numbers.filter(n=>n.column !== number.column), {column:number.column, kind:number.kind, decimals:number.decimals}]});
  }
  function addCalc() {
    const right = calc.right === '#' ? {value:Number(calc.number)} : {column:calc.right};
    if (!calc.name.trim() || !calc.left || !calc.right || (calc.right === '#' && (calc.number === '' || !Number.isFinite(right.value)))) return setError('계산 열의 이름, 두 값을 모두 정해 주세요.');
    if (source.includes(calc.name.trim())) return setError('같은 이름의 열이 이미 있습니다.');
    save({...view, calcs:[...view.calcs, {name:calc.name.trim(), left:{column:calc.left}, op:calc.op, right}]});
    setCalc({name:'', left:'', op:'/', right:'', number:''});
  }
  function addFormat() {
    if (format.kind === 'scale') return save({...view, formats:[...view.formats, {kind:'scale', column:format.column}]});
    if (format.value === '') return setError('조건에 쓸 값을 적어 주세요.');
    const n = Number(format.value);
    save({...view, formats:[...view.formats, {kind:'rule', column:format.column, op:format.op, value:Number.isFinite(n) && format.value.trim() !== '' ? n : format.value, tone:format.tone}]});
  }
  const pivot = view.pivot ?? {rows:[], column:'', value:'', agg:'sum'};
  function setPivot(patch) {
    const next = {...pivot, ...patch};
    next.rows = next.rows.filter(Boolean);
    if (next.column && next.rows.includes(next.column)) next.column = '';
    if (!next.rows.length) return save({...view, pivot:null});
    if (next.agg !== 'count' && !next.value) next.value = numericSource.find(c=>!next.rows.includes(c) && c !== next.column) ?? '';
    if (next.agg !== 'count' && !next.value) return setError('피벗에서 집계할 숫자 열을 골라 주세요.');
    save({...view, pivot:next});
  }
  return <details className="table-tools">
    <summary>표 도구{applied.length > 0 && <small> · 적용: {applied.join(', ')}</small>}</summary>
    {shown.notes.map((note,i)=><p key={i} className="table-note" role="status">{note}</p>)}
    {run.result.truncated && !isEmptyView(view) && <p className="table-note">화면에 받은 {run.result.rows.length.toLocaleString('ko-KR')}행으로 계산한 표입니다. 전체 행 기준 값이 필요하면 SQL에서 집계해 주세요.</p>}
    <fieldset disabled={busy}>
      <div className="tool-row"><b>피벗</b>
        <label>행 <select aria-label="피벗 행" value={pivot.rows[0] ?? ''} onChange={e=>setPivot({rows:[e.target.value, ...pivot.rows.slice(1)]})}>
          <option value="">사용 안 함</option>{source.map(c=><option key={c}>{c}</option>)}</select></label>
        {pivot.rows.length > 0 && <>
          <label>둘째 행 <select aria-label="피벗 둘째 행" value={pivot.rows[1] ?? ''} onChange={e=>setPivot({rows:[pivot.rows[0], e.target.value]})}>
            <option value="">없음</option>{source.filter(c=>c !== pivot.rows[0]).map(c=><option key={c}>{c}</option>)}</select></label>
          <label>가로 열 <select aria-label="피벗 가로 열" value={pivot.column} onChange={e=>setPivot({column:e.target.value})}>
            <option value="">없음</option>{source.filter(c=>!pivot.rows.includes(c)).map(c=><option key={c}>{c}</option>)}</select></label>
          <label>집계 <select aria-label="피벗 집계" value={pivot.agg} onChange={e=>setPivot({agg:e.target.value})}>{AGGS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
          {pivot.agg !== 'count' && <label>값 <select aria-label="피벗 값" value={pivot.value} onChange={e=>setPivot({value:e.target.value})}>
            {numericSource.map(c=><option key={c}>{c}</option>)}</select></label>}</>}
      </div>
      <div className="tool-row"><b>계산 열</b>
        {view.calcs.map((c,i)=><span key={c.name} className="tool-chip">{c.name} = {c.left.column ?? c.left.value} {opSign[c.op]} {c.right.column ?? c.right.value}
          <button type="button" className="link" aria-label={'계산 열 삭제: '+c.name} onClick={()=>save({...view, calcs:view.calcs.filter((_,j)=>j !== i)})}><Icon name="x" size={14}/></button></span>)}
        <input placeholder="새 열 이름" aria-label="계산 열 이름" size={10} value={calc.name} onChange={e=>setCalc({...calc, name:e.target.value})}/>
        <select aria-label="계산 왼쪽 열" value={calc.left} onChange={e=>setCalc({...calc, left:e.target.value})}><option value="">열…</option>{numericSource.map(c=><option key={c}>{c}</option>)}</select>
        <select aria-label="계산 방법" value={calc.op} onChange={e=>setCalc({...calc, op:e.target.value})}>{CALC_OPS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="계산 오른쪽 값" value={calc.right} onChange={e=>setCalc({...calc, right:e.target.value})}><option value="">열…</option>{numericSource.map(c=><option key={c}>{c}</option>)}<option value="#">숫자 직접 입력</option></select>
        {calc.right === '#' && <input aria-label="계산에 쓸 숫자" inputMode="decimal" size={6} value={calc.number} onChange={e=>setCalc({...calc, number:e.target.value})}/>}
        <button type="button" className="small tool-add" onClick={addCalc}>계산 열 추가</button>
      </div>
      <div className="tool-row"><b>서식</b>
        {view.formats.map((f,i)=><span key={i} className="tool-chip">{f.column === '*' ? '숫자 열 전체' : f.column} · {f.kind === 'scale' ? '색 단계' : `${f.op} ${f.value} → ${toneName[f.tone]}`}
          <button type="button" className="link" aria-label={'서식 삭제 '+(i+1)} onClick={()=>save({...view, formats:view.formats.filter((_,j)=>j !== i)})}><Icon name="x" size={14}/></button></span>)}
        <select aria-label="서식 열" value={format.column} onChange={e=>setFormat({...format, column:e.target.value})}><option value="*">숫자 열 전체</option>{shown.columns.map(c=><option key={c}>{c}</option>)}</select>
        <select aria-label="서식 종류" value={format.kind} onChange={e=>setFormat({...format, kind:e.target.value})}><option value="scale">색 단계(작은 값 → 큰 값)</option><option value="rule">조건에 맞으면 색</option></select>
        {format.kind === 'rule' && <><select aria-label="서식 조건" value={format.op} onChange={e=>setFormat({...format, op:e.target.value})}>{RULE_OPS.map(o=><option key={o}>{o}</option>)}</select>
          <input aria-label="서식 기준 값" size={7} value={format.value} onChange={e=>setFormat({...format, value:e.target.value})}/>
          <select aria-label="서식 색" value={format.tone} onChange={e=>setFormat({...format, tone:e.target.value})}>{TONES.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></>}
        <button type="button" className="small tool-add" onClick={addFormat}>서식 추가</button>
      </div>
      <div className="tool-row"><b>숫자 형식</b>
        {view.numbers.map(n=><span key={n.column} className="tool-chip">{n.column} · {specLabel(n)}
          <button type="button" className="link" aria-label={'숫자 형식 삭제: '+n.column} onClick={()=>save({...view, numbers:view.numbers.filter(x=>x.column !== n.column)})}><Icon name="x" size={14}/></button></span>)}
        <select aria-label="숫자 형식 열" value={number.column} onChange={e=>setNumber({...number, column:e.target.value})}><option value="">열…</option>{numericSource.map(c=><option key={c}>{c}</option>)}</select>
        <select aria-label="숫자 형식 종류" value={number.kind} onChange={e=>setNumber({...number, kind:e.target.value})}>{NUMBER_KINDS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="숫자 형식 소수 자릿수" value={number.decimals} onChange={e=>setNumber({...number, decimals:e.target.value === 'auto' ? 'auto' : Number(e.target.value)})}>
          {DECIMAL_CHOICES.map(d=><option key={d} value={d}>{d === 'auto' ? '소수 자동' : `소수 ${d}자리`}</option>)}</select>
        <button type="button" className="small tool-add" onClick={addNumber}>형식 적용</button>
        <small>이 셀의 표와 차트에만 적용 · 다른 열은 설정의 ‘숫자 표시’를 따름</small>
      </div>
      <div className="tool-row"><b>열 보이기</b>
        {(view.pivot ? shown.columns.concat(view.hidden.filter(h=>!shown.columns.includes(h))) : source).map(c=><label key={c} className="tool-check"><input type="checkbox" checked={!view.hidden.includes(c)}
          onChange={e=>save({...view, hidden:e.target.checked ? view.hidden.filter(h=>h !== c) : [...view.hidden, c]})}/> {c}</label>)}
      </div>
      <div className="tool-row"><label className="tool-check"><input type="checkbox" checked={view.totals} onChange={e=>save({...view, totals:e.target.checked})}/> <b>합계 행</b> (숫자 열의 합)</label>
        {!isEmptyView(view) && <button type="button" className="small" onClick={()=>save(emptyView())}>표 도구 모두 지우기</button>}</div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>;
}
