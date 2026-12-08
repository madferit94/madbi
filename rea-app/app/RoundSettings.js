'use client';

import {useEffect, useRef, useState} from 'react';
import Icon from './Icon';

const kinds = {count:'행 수', sum:'합계', ratio:'비율'};
const ops = ['=', '!=', '<', '<=', '>', '>=', 'in', 'is true', 'is false'];
const booleanOp = op => op === 'is true' || op === 'is false';
const opLabel = op => ({'in':'목록에 포함', 'is true':'참', 'is false':'거짓'}[op] ?? op);

export async function comparisonRequest(id, options, query = '') {
  const res = await fetch('/api/analyses/'+encodeURIComponent(id)+'/comparison'+query,
    {cache:'no-store', ...options});
  const data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error || '비교 정보를 읽을 수 없습니다.'), {duplicateRows:data.duplicateRows});
  return data;
}

export function postComparison(id, body, signal) {
  return comparisonRequest(id, {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
}

function PickColumns({label, columns, values, onChange}) {
  return <div className="cmp-columns"><span>{label}</span><div className="cmp-picks">
    {values.map(value=><button type="button" key={value} className="small" aria-label={label+'에서 '+value+' 빼기'}
      onClick={()=>onChange(values.filter(v=>v!==value))}>{value} <Icon name="x" size={12}/></button>)}
    <select value="" aria-label={label+' 추가'} onChange={e=>onChange([...values,e.target.value])}>
      <option value="">열 추가…</option>{columns.filter(c=>!values.includes(c)).map(c=><option key={c}>{c}</option>)}
    </select></div></div>;
}

function FilterEditor({label,columns,filters,onChange}) {
  function patch(i, value) { onChange(filters.map((f,j)=>j===i ? {...f,...value} : f)); }
  return <fieldset className="cmp-filters"><legend>{label}</legend>
    {filters.length===0 && <small>모든 행</small>}
    {filters.map((f,i)=><div className="cmp-filter" key={i}>
      <select aria-label={label+' 열 '+(i+1)} value={f.column} onChange={e=>patch(i,{column:e.target.value})}>
        {columns.map(c=><option key={c}>{c}</option>)}</select>
      <select aria-label={label+' 연산 '+(i+1)} value={f.op} onChange={e=>patch(i,{op:e.target.value,value:''})}>
        {ops.map(op=><option key={op} value={op}>{opLabel(op)}</option>)}</select>
      {f.op==='in' ? <textarea aria-label={label+' 값 '+(i+1)} placeholder="한 줄에 값 하나" rows={2}
        value={Array.isArray(f.value) ? f.value.join('\n') : f.value ?? ''} onChange={e=>patch(i,{value:e.target.value})}/> :
        !booleanOp(f.op) && <input aria-label={label+' 값 '+(i+1)} value={f.value ?? ''} placeholder="비교할 값"
          onChange={e=>patch(i,{value:e.target.value})}/>}
      <button type="button" className="small icon" aria-label={label+' '+(i+1)+' 삭제'} onClick={()=>onChange(filters.filter((_,j)=>j!==i))}><Icon name="x"/></button>
    </div>)}
    <button type="button" className="small" disabled={!columns.length}
      onClick={()=>onChange([...filters,{column:columns[0],op:'=',value:''}])}>조건 추가</button>
  </fieldset>;
}

function serializedFilter(f) {
  if (booleanOp(f.op)) return {column:f.column,op:f.op};
  if (f.op==='in') return {...f,value:Array.isArray(f.value) ? f.value : String(f.value??'').split('\n').map(v=>v.trim()).filter(Boolean)};
  return {...f,value:f.value??''};
}

function MetricEditor({metric,onChange,columns,onSave,onCancel,busy}) {
  function change(fields) { onChange({...metric,...fields}); }
  function submit(e) {
    e.preventDefault();
    const definition={label:metric.label.trim(), kind:metric.kind, filters:metric.filters.map(serializedFilter), groupBy:metric.groupBy};
    if (metric.id) definition.id=metric.id;
    if (metric.kind==='sum') definition.sumColumn=metric.sumColumn;
    if (metric.kind==='ratio') definition.numerator={filters:(metric.numerator?.filters ?? []).map(serializedFilter)};
    onSave(definition);
  }
  return <form className="cmp-editor" onSubmit={submit}>
    <div className="cmp-definition-top"><label>지표 이름<input required value={metric.label} onChange={e=>change({label:e.target.value})}/></label>
    <label>계산 방식<select value={metric.kind} onChange={e=>change({kind:e.target.value})}>
      {Object.entries(kinds).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label></div>
    {metric.kind==='sum' && <label>합계를 구할 열<select value={metric.sumColumn ?? ''} onChange={e=>change({sumColumn:e.target.value})} required>
      <option value="">열 선택…</option>{columns.map(c=><option key={c}>{c}</option>)}</select></label>}
    <FilterEditor label={metric.kind==='ratio'?'분모 조건':'집계 조건'} columns={columns} filters={metric.filters}
      onChange={filters=>change({filters})}/>
    {metric.kind==='ratio' && <><small>분모를 통과한 행 중 아래 조건도 충족한 행을 분자로 셉니다.</small>
      <FilterEditor label="분자 조건" columns={columns} filters={metric.numerator?.filters ?? []}
        onChange={filters=>change({numerator:{filters}})}/></>}
    <PickColumns label="그룹 열" columns={columns} values={metric.groupBy} onChange={groupBy=>change({groupBy})}/>
    <div className="cmp-actions"><button type="submit" className="small primary" disabled={busy||!metric.label.trim()}>지표 저장</button>
      <button className="small" type="button" disabled={busy} onClick={onCancel}>취소</button></div>
  </form>;
}

const blankMetric = () => ({label:'',kind:'count',groupBy:[],filters:[]});
export default function RoundSettings({analysisId,request,onClose,onSaved}) {
  const dialog=useRef(null);
  const [settings,setSettings]=useState(null);
  const [keys,setKeys]=useState([]);
  const [metric,setMetric]=useState(null);
  const [busy,setBusy]=useState(false);
  const [drafting,setDrafting]=useState(!!request.draft);
  const [error,setError]=useState('');
  const [duplicates,setDuplicates]=useState([]);
  const [notice,setNotice]=useState('');
  const [removing,setRemoving]=useState(null);
  useEffect(()=>{
    const el=dialog.current; el.showModal();
    const controller=new AbortController();
    comparisonRequest(analysisId,{signal:controller.signal},'?view=settings')
      .then(data=>{if (!controller.signal.aborted) {setSettings(data);setKeys(data.keyColumns);}})
      .catch(err=>{if (!controller.signal.aborted) setError(err.message);});
    if (request.draft) request.draft.then(result=>{
      if (controller.signal.aborted) return;
      setDrafting(false);
      if (result.error) {setError(result.error);setMetric(blankMetric());return;}
      const {id:ignored,...draft}=result.metric;
      setMetric({...blankMetric(),...draft});
      setNotice('에이전트 초안입니다. 계산 조건을 확인한 뒤 저장하세요.');
    });
    return ()=>{controller.abort();};
  },[analysisId,request]);

  async function save(body) {
    setBusy(true);setError('');setDuplicates([]);setNotice('');
    try {
      const data=await postComparison(analysisId,body);
      setSettings(old=>({...old,...data}));
      if (body.action==='keys') {setKeys(data.keyColumns);setNotice('행 키를 저장했습니다.');}
      else {setMetric(null);setRemoving(null);setNotice(body.action==='metric'?'지표를 저장했습니다.':'지표를 삭제했습니다.');}
      onSaved();
    } catch (err) {setError(err.message);setDuplicates(err.duplicateRows ?? []);}
    finally {setBusy(false);}
  }
  function edit(m) {setMetric(m);setRemoving(null);setNotice('');setError('');setDuplicates([]);}
  return <dialog ref={dialog} className="cmp-dialog" aria-label="행 키와 지표" onCancel={e=>{if (busy) e.preventDefault();}} onClose={onClose}>
    <header><h2>행 키와 지표</h2><button className="small icon" type="button" aria-label="설정 닫기" disabled={busy} onClick={()=>dialog.current.close()}><Icon name="x"/></button></header>
    {!settings && !error && <p role="status">설정 읽는 중…</p>}
    {settings && <><section className="cmp-config-section"><h3>보고서의 행 키</h3>
      <small>한 행을 구별하는 열을 고르세요. 이 보고서의 모든 회차에 적용됩니다.</small>
      <fieldset disabled={busy || drafting} className="cmp-key-fields">
        <PickColumns label="키 열" columns={settings.columns} values={keys} onChange={v=>{setKeys(v);setDuplicates([]);setError('');setNotice('');}}/>
        <button type="button" className="small" disabled={!keys.length || JSON.stringify(keys)===JSON.stringify(settings.keyColumns)}
          onClick={()=>save({action:'keys',keyColumns:keys})}>행 키 검사·저장</button></fieldset>
      {duplicates.length>0 && <div className="cmp-duplicates"><b>중복된 키와 예시 행</b><ul>{duplicates.slice(0,5).map(({key,row},i)=>
        <li key={i}>{JSON.stringify(key)}<br/>{JSON.stringify(row)}</li>)}</ul></div>}
    </section><section className="cmp-config-section"><div className="cmp-section-head"><h3>저장된 지표</h3>
      {!metric && <button className="small" type="button" disabled={busy||drafting} onClick={()=>edit(blankMetric())}>지표 만들기</button>}</div>
      {!metric && !drafting && (settings.metrics.length ? <ul className="cmp-definitions">{settings.metrics.map(m=><li key={m.id}>
        <span><b>{m.label}</b> <small>{kinds[m.kind]}</small></span><div>
        {removing===m.id ? <><button type="button" className="small" disabled={busy} onClick={()=>save({action:'remove',metricId:m.id})}>삭제 확정</button>
          <button type="button" className="small" disabled={busy} onClick={()=>setRemoving(null)}>취소</button></> :
          <><button type="button" className="small" onClick={()=>edit(m)}>편집</button><button type="button" className="small" onClick={()=>setRemoving(m.id)}>삭제</button></>}</div>
      </li>)}</ul> : <small>아직 저장한 지표가 없습니다.</small>)}
      {drafting && <p role="status">{request.agentName}에서 지표 정의를 제안하고 있습니다…</p>}
      {metric && <fieldset className="cmp-edit-fields" disabled={busy}><MetricEditor metric={metric} onChange={setMetric} columns={settings.columns}
        onCancel={()=>edit(null)} onSave={m=>save({action:'metric',metric:m})} busy={busy}/></fieldset>}
    </section></>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{busy && <p role="status">저장 중…</p>}
  </dialog>;
}
