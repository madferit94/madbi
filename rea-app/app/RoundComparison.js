'use client';

import {formatWith} from '../lib/number-format.mjs';
import {useEffect,useRef,useState} from 'react';
import {comparisonRequest} from './RoundSettings';
import RoundComparisonChart from './RoundComparisonChart';

const limit = 50;
const kindLabel = {added:'추가',modified:'수정',deleted:'삭제'};
const count = new Intl.NumberFormat('ko-KR');
// Values follow Settings → 숫자 표시; with 자동 they keep this screen's own precision.
const num = {format:v=>formatWith(v,{maximumSignificantDigits:15})};
const percent = {format:v=>formatWith(v,{minimumFractionDigits:2,maximumFractionDigits:2},true)};
const scalar = v => v===null || v===undefined ? 'NULL' : v==='' ? '빈 문자열' : typeof v==='object' ? JSON.stringify(v) : String(v);
export const pairs = obj => Object.entries(obj ?? {}).map(([k,v])=>k+' = '+scalar(v)).join(' · ');
const filtersLabel = fs => (fs??[]).map(f=>f.column+' '+({'is true':'참','is false':'거짓','in':'목록에 포함'}[f.op]??f.op)+
  (f.op==='is true'||f.op==='is false'?'':' '+(Array.isArray(f.value)?f.value.map(scalar).join(', '):scalar(f.value)))).join(' 그리고 ')||'모든 행';

function exactNumber(value) {
  return typeof value==='string' && /^-?\d+$/.test(value) ? BigInt(value) : value;
}
function formatValue(value) {
  return typeof value==='bigint' || Number.isInteger(value) ? count.format(value) : num.format(value);
}
export function statValue(stat,kind) {
  if (stat?.value==null) return '—';
  return kind==='ratio' ? percent.format(stat.value*100)+'%' : formatValue(exactNumber(stat.value));
}
function MetricValue({stat,kind}) {
  return <><span>{statValue(stat,kind)}</span>{kind==='ratio' && <small>{stat?.numerator ?? 0}/{stat?.denominator ?? 0}</small>}</>;
}
export function delta(value,kind) {
  if (value==null) return '—';
  const amount=exactNumber(value);
  if (amount===0 || amount===0n) return '변동 없음';
  if (kind!=='ratio') return (amount<0?'−':'+')+formatValue(amount<0?-amount:amount);
  const points=Math.abs(Number(amount))*100;
  return (value<0?'-':'+')+(points<0.005?num.format(points):percent.format(points))+'%p';
}
function Pager({name,total,offset,onChange}) {
  if (total<=limit) return null;
  return <nav className="cmp-pager" aria-label={name+' 페이지'}><span>{count.format(offset+1)}–{count.format(Math.min(total,offset+limit))} / {count.format(total)}</span>
    <button type="button" className="small" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-limit))}>이전</button>
    <button type="button" className="small" disabled={offset+limit>=total} onClick={()=>onChange(offset+limit)}>다음</button></nav>;
}
function ChangedFields({row}) {
  // Added and deleted rows may not carry a changes array; their full side is still available.
  const fields = row.changes?.length ? row.changes : Object.keys(row.before ?? row.after ?? {}).map(column=>
    ({column,before:row.before?.[column],after:row.after?.[column]}));
  return <details><summary>{row.kind==='modified' ? '바뀐 열 '+fields.length+'개' : '행 값 보기'}</summary>
    <dl>{fields.map(f=><div key={f.column}><dt>{f.column}</dt>
      <dd>{row.kind!=='added' && scalar(f.before)}{row.kind==='modified' && ' → '}{row.kind!=='deleted' && scalar(f.after)}</dd></div>)}</dl></details>;
}
const yes = v => v==null?'해당 없음':v?'충족':'미충족';

export default function RoundComparison({analysisId,family,onSettings,open}) {
  const [selected,setSelected]=useState(null);
  const [metricOffset,setMetricOffset]=useState(0);
  const [offset,setOffset]=useState(0);
  const [retry,setRetry]=useState(0);
  const [response,setResponse]=useState(null);
  const detail=useRef(null);
  // Bring the row list to the top of the view and mark it briefly, so opening it is visible
  // even when the same rows were already listed further down the page.
  const [flash,setFlash]=useState(false);
  function reveal() {
    detail.current?.scrollIntoView({block:'start'});
    setFlash(true); setTimeout(()=>setFlash(false),1800);
  }
  // A chat answer's ‘근거 N건 보기’ opened this metric group (the reference kept with that answer).
  const [opened,setOpened]=useState(null);
  // The chat on the right follows the metric group chosen here; link=true also attaches it to the input box.
  function announce(target,link) {
    window.dispatchEvent(new CustomEvent('madbi:compare-target',{detail:{link,
      target:{analysisId,metricId:target.metricId,label:target.label,kind:target.kind,group:target.group ?? {}}}}));
  }
  useEffect(()=>{
    if (!open) return;
    const target={metricId:open.metricId,label:open.label,kind:open.kind,group:open.group ?? {}};
    setSelected(target);setOffset(0);setOpened(open);scrollToRows.current=true;
    reveal();
    announce(target,true);
  },[open]);
  const scrollToRows=useRef(false);
  const current=family?.current;
  const parent=family?.rounds.find(r=>r.id===current?.parentId);
  const params=new URLSearchParams({offset:String(offset),metricOffset:String(metricOffset),limit:String(limit)});
  if (selected) {params.set('metricId',selected.metricId);params.set('group',JSON.stringify(selected.group));}
  const query='?'+params.toString();
  useEffect(()=>{
    if (!current?.parentId) return;
    const controller=new AbortController();
    comparisonRequest(analysisId,{signal:controller.signal},query)
      .then(data=>{if (!controller.signal.aborted) setResponse({query,data});})
      .catch(err=>{if (!controller.signal.aborted) setResponse({query,error:err.message,duplicates:err.duplicateRows});});
    return ()=>controller.abort();
  },[analysisId,current?.parentId,query,retry]);
  const data=response?.query===query ? response.data : null;
  const failure=response?.query===query ? response.error : null;
  useEffect(()=>{
    if (scrollToRows.current && data) {reveal();scrollToRows.current=false;}
  },[data]);
  if (!current) return <p role="status">회차 정보 읽는 중…</p>;
  if (!parent) {
    const children=family.rounds.filter(r=>r.parentId===current.id);
    return <section className="cmp-result"><h2>지난 회차와 비교</h2>
      <p>이 보고서에서 갱신한 회차를 열면 두 원본을 비교할 수 있습니다.</p>
      {children.map(r=><a className="cmp-child" key={r.id} href={'/analysis/'+r.id+'?view=compare'}>회차 {current.number} → 회차 {r.number} 비교 열기</a>)}</section>;
  }
  function selectMetric(m) {
    if (selected?.metricId===m.metricId && JSON.stringify(selected.group)===JSON.stringify(m.group ?? {}) && offset===0) {
      reveal();
      return;
    }
    const target={metricId:m.metricId,label:m.label,kind:m.kind,group:m.group ?? {}};
    setSelected(target);setOffset(0);setOpened(null);scrollToRows.current=true;
    announce(target,false);
  }
  function explain() {
    announce(selected,true);
    window.dispatchEvent(new CustomEvent('madbi:open-chat'));
  }
  // The answer was written about N rows; say so when the comparison no longer shows the same rows.
  const drift=opened && selected && data && offset===0 && opened.metricId===selected.metricId &&
    JSON.stringify(opened.group ?? {})===JSON.stringify(selected.group) && Number.isSafeInteger(opened.rowTotal) &&
    (opened.rowTotal!==data.rowTotal || (opened.keys?.length>0 &&
      JSON.stringify(opened.keys.slice(0,data.rows.length))!==JSON.stringify(data.rows.slice(0,opened.keys.length).map(r=>r.key))));
  return <section className="cmp-result"><header className="cmp-section-head"><h2>지난 회차와 비교</h2><span>회차 {parent.number} → 회차 {current.number}</span></header>
    {failure ? <><p role="alert">{failure}</p>
      {response.duplicates?.length>0 && <ul>{response.duplicates.slice(0,5).map(({key,row},i)=><li key={i}>{pairs(key)} · {pairs(row)}</li>)}</ul>}
      <div className="cmp-actions"><button className="small" onClick={onSettings}>행 키와 지표 설정</button>
      <button className="small" onClick={()=>{setResponse(null);setRetry(n=>n+1);}}>다시 확인</button></div></> :
      !data ? <p role="status">두 원본의 비교 결과를 읽고 있습니다…</p> : <>
    <dl className="cmp-counts">{Object.entries(kindLabel).map(([k,label])=><div key={k}><dt>{label}</dt><dd>{count.format(data.summary[k])}<small>행</small></dd></div>)}</dl>
    <div className="cmp-section-head"><h3>지표 비교</h3>{data.metricTotal>0 && <small>지표를 누르면 영향을 준 행을 확인할 수 있습니다.</small>}</div>
    {data.metricIssues?.length>0 && <section aria-label="계산할 수 없는 지표"><small>이 회차에서 계산할 수 없는 지표</small>
      <ul>{data.metricIssues.map(issue=><li key={issue.metricId}><b>{issue.label}</b> · {issue.message}</li>)}</ul></section>}
    {data.metrics.length===0 ? <p>{data.metricIssues?.length?'표시할 지표 값이 없습니다.':'저장한 지표 또는 조건에 맞는 그룹이 없습니다.'} <button type="button" className="link" onClick={onSettings}>지표 설정 열기</button></p> :
      <><RoundComparisonChart metrics={data.metrics} previousRound={parent.number} currentRound={current.number}
        onSelect={selectMetric} selected={selected} groupLabel={pairs} formatValue={statValue} formatDelta={delta}/>
      <div className="cmp-scroll"><table className="cmp-values"><thead><tr><th>지표 · 그룹</th><th>이전 값</th><th>현재 값</th><th>차이</th></tr></thead>
      <tbody>{data.metrics.map(m=>{
        const id=m.metricId+'|'+JSON.stringify(m.group ?? {});
        const active=!!selected && selected.metricId===m.metricId && JSON.stringify(selected.group)===JSON.stringify(m.group ?? {});
        return <tr key={id} data-active={active} onClick={()=>selectMetric(m)}><th scope="row">
          <button type="button" className="link" aria-pressed={active} onClick={e=>{e.stopPropagation();selectMetric(m);}}>
            {m.label}{Object.keys(m.group??{}).length>0 && <small>{pairs(m.group)}</small>}</button></th>
          <td><MetricValue stat={m.before} kind={m.kind}/></td><td><MetricValue stat={m.after} kind={m.kind}/></td><td>{delta(m.difference,m.kind)}</td></tr>;
      })}</tbody></table></div></>}
    <Pager name="지표" total={data.metricTotal} offset={metricOffset} onChange={value=>{setMetricOffset(value);setSelected(null);setOffset(0);}}/>
    <section ref={detail} className={'cmp-row-section'+(flash?' is-revealed':'')}><div className="cmp-section-head"><h3>{selected ? '영향을 준 행' : '변경 행'} <small>{count.format(data.rowTotal)}행</small></h3>
      {selected && <button type="button" className="small" onClick={()=>{setSelected(null);setOffset(0);}}>전체 변경 행 보기</button>}</div>
    {selected && <div className="cmp-applied"><b>{selected.label}</b>{pairs(selected.group) && <span>그룹 · {pairs(selected.group)}</span>}
      <span>{selected.kind==='ratio'?'분모 조건':'집계 조건'} · {filtersLabel(data.filters)}</span>
      {selected.kind==='ratio' && <span>분자 조건 · {filtersLabel(data.numeratorFilters)}</span>}
      <button type="button" className="small cmp-explain" onClick={explain}>이 변화 설명해줘</button></div>}
    {drift && <p className="cmp-drift" role="status">이 답변을 받을 때는 근거가 {count.format(opened.rowTotal)}건이었습니다. 그 뒤 원본이나 지표 설정이 바뀌어 지금 보이는 행은 그때와 다릅니다.</p>}
    {data.rows.length===0 ? <p>{selected?'이 지표에 해당하는 변경 행이 없습니다.':'변경된 행이 없습니다.'}</p> :
      <div className="cmp-scroll"><table className="cmp-changes"><thead><tr><th>변경</th><th>행 키</th><th>변경 내용</th>
      {selected?.kind==='ratio' && <th>분자 조건 <small>이전 → 현재</small></th>}</tr></thead><tbody>{data.rows.map(row=>
        <tr key={JSON.stringify(row.key)}><td>{kindLabel[row.kind]}</td><th scope="row">{pairs(row.key)}</th><td><ChangedFields row={row}/></td>
        {selected?.kind==='ratio' && <td>{yes(row.beforeNumerator)} → {yes(row.afterNumerator)}</td>}</tr>)}</tbody></table></div>}
    <Pager name="변경 행" total={data.rowTotal} offset={offset} onChange={setOffset}/></section>
    </>}
  </section>;
}
