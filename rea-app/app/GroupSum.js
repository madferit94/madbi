'use client';

import { useLayoutEffect, useState } from 'react';
import { AskAboutResult } from './OpenResultQuestion';
import { ExecutionTable } from './CollaborationResult';
import { sha256 } from './PythonHelp';
import { groupRowLimit, matchesGroupSum } from '../lib/group-sum.mjs';

export default function GroupSum(props) {
  const [group,setGroup] = useState('');
  const [value,setValue] = useState('');
  const [denominator,setDenominator] = useState('');
  function selector(label, current, change, ...others) {
    return <label>{label} <select value={current} onChange={e => change(e.target.value)}>
      <option value="">열 선택</option>
      {props.columns.map((name,i) => <option key={i} value={i} disabled={others.includes(String(i))}>{i+1}번 · {name}</option>)}
    </select></label>;
  }
  return <section aria-label="SQL 그룹 합계"><h3>그룹별 합계</h3>
    {selector('그룹 열',group,setGroup,value,denominator)} {selector('합산할 값 열',value,setValue,group,denominator)}
    {props.sourceId==='csv-'+props.analysisId && selector('비율 분모 열 (선택)',denominator,setDenominator,group,value)}
    {denominator!=='' && <p>첫 값 열을 분자로 사용합니다. 각 열의 빈 값은 합계에서 따로 제외합니다.</p>}
    <p>빈 그룹·빈 값은 제외합니다. 그룹 이름순으로 최대 {groupRowLimit}행을 표시합니다.</p>
    <Run key={JSON.stringify([group,value,denominator])} denominator={denominator} {...props} group={group} value={value}/>
  </section>;
}

function Run({registeredSqlResults,registerGroupResult,analysisId,cellId,sourceId,inputVersion,saved,columns,group,value,denominator,setRatioSource}) {
  const [state,setState] = useState(null);
  async function run() {
    setState({busy:true});
    try {
      const key = {requestId:crypto.randomUUID(),analysisId,cellId,sourceId,inputVersion,codeVersion:await sha256(saved),
        groupIndex:Number(group),valueIndex:Number(value),...(denominator!=='' ? {denominatorIndex:Number(denominator)} : {})};
      const response = await fetch('/api/analyses/'+analysisId+'/cells/'+cellId+'/group-sum',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(key)});
      const result = await response.json();
      if (!response.ok) { setState({error:result.error || '집계를 확인하지 못했습니다.'}); return; }
      if (!matchesGroupSum(key,result,columns)) throw Error();
      setState({result});
    } catch { setState({error:'이 셀의 요청과 일치하는 집계 결과를 확인하지 못했습니다.'}); }
  }
  const result = state?.result;
  useLayoutEffect(() => {
    if (result?.denominatorIndex!==undefined) {
      return ()=>setRatioSource?.(current=>current?.executionId===result.executionId ? null : current);
    }
    if (result?.rows.length && registerGroupResult) return registerGroupResult(result);
  }, [result, registerGroupResult,setRatioSource]);
  return <><button disabled={group==='' || value==='' || state?.busy} onClick={run}>
    {state?.busy ? '집계 중…' : '로컬 SQL로 그룹 합계 계산'}</button>
    {state?.error && <p role="alert">{state.error}</p>}
    {result?.denominatorIndex!==undefined && <>
      <ExecutionTable columns={result.columns} rows={result.rows} caption={'두 지표 합계 · SQL 실행 '+result.executionId}/>
      {result.ratioAvailable ? <button type="button" onClick={()=>setRatioSource(result)}>이 실행을 Python 비율 입력으로 선택</button>
        : <p>전체 그룹이 검증된 결과만 Python 비율 입력으로 사용할 수 있습니다.</p>}
    </>}
    {result && result.denominatorIndex===undefined && <GroupSumOutput key={result.executionId} result={result}
      attachable={registeredSqlResults === undefined || registeredSqlResults.includes(result)}/>}</>;
}

export function GroupSumChart({result, caption, color="var(--accent)", figureRef}) {
  const maximum = Math.max(...result.rows.map(([,total]) => Math.abs(Number(total))));
  return <figure ref={figureRef} data-execution-id={result.executionId} style={{margin:'1rem 0'}} aria-label={caption}>
    <figcaption>{caption} · {result.columns.join(' / ')}</figcaption>
    <p>중앙선은 0입니다. 왼쪽은 음수, 오른쪽은 양수입니다.</p>
    <ul style={{listStyle:"none", padding:0}}>{result.rows.map(([group,total]) => {
      const value = Number(total);
      const width = maximum ? 50 * Math.abs(value) / maximum : 0;
      return <li key={group} style={{display:"grid", gridTemplateColumns:"1fr 2fr 1fr", alignItems:"center", gap:".75rem", overflowWrap:"anywhere"}}>
        <span>{group}</span>
        <svg style={{width:"100%", height:"1rem", color}} viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
          {total!==null && <rect x={value < 0 ? 50 - width : 50} y="2" width={width} height="6" fill="currentColor"/>}
          <line x1="50" x2="50" y1="0" y2="10" stroke="currentColor" vectorEffect="non-scaling-stroke"/>
        </svg>
        <span style={{textAlign:"right", fontVariantNumeric:"tabular-nums"}}>{total ?? "NULL"}</span>
      </li>;
    })}</ul>
  </figure>;
}

export function GroupSumOutput({result, attachable = true}) {
  const [chart,setChart] = useState(false);
  const caption = result.truncated ? `그룹 합계 · 처음 ${groupRowLimit}행` : `그룹 합계 · ${result.rows.length}행`;
  return <div data-execution-id={result.executionId} data-cell-id={result.cellId}
    data-input-version={result.inputVersion} data-code-version={result.codeVersion}>
    <p>로컬 SQL 실행 {result.executionId}</p>
    {attachable && result.rows.length > 0 && <AskAboutResult result={result}/>}
    {result.rows.length ? <>
      {attachable ? <button type="button" onClick={() => setChart(!chart)}>
        {chart ? '표로 보기' : '막대 차트로 보기'}
      </button> : <p role="status">이 실행은 현재 첨부 후보에서 제외됐습니다. 그룹 합계를 다시 계산하면 차트와 첨부에 사용할 수 있습니다.</p>}
      {attachable && chart ? <GroupSumChart result={result} caption={caption}/> :
        <ExecutionTable columns={result.columns} rows={result.rows} caption={caption}/>}
    </> : <p role="status">집계할 행이 없습니다.</p>}
  </div>;
}
