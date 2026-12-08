'use client';

import {useEffect, useState} from 'react';
import {AgentMark} from './AgentChat';

// ‘평가’ tab: questions with a known answer (saved from checked cells). Running the suite asks the
// chosen agent each question again from scratch; an item passes when every number of the saved
// answer appears in the new result. Nothing in the notebook changes.
const json = async (url, init) => { const r = await fetch(url,{cache:'no-store',...init}); const b = await r.json().catch(()=>null);
  if (!r.ok) throw Error(b?.error || '요청을 처리하지 못했습니다.'); return b; };
const NAMES = {codex:'Codex', claude:'Claude Code', antigravity:'Antigravity'};
const when = ms => new Date(ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

// The cell button: save this cell's question and result as an evaluation item.
export function EvalButton({analysisId, run}) {
  const own = run.manual ? '' : run.question ?? '';
  const [state,setState] = useState({open:false, question:own, message:'', busy:false});
  async function add(question) {
    setState(s=>({...s, busy:true, message:''}));
    try {
      await json(`/api/analyses/${analysisId}/evals`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'add', runId:run.id, question})});
      setState(s=>({...s, busy:false, open:false, message:'평가 항목으로 저장했습니다(‘평가’ 탭).'}));
    } catch (failure) { setState(s=>({...s, busy:false, open:true, message:failure.message})); }
  }
  return <span className="eval-add">
    {!state.open ? <button type="button" className="small" disabled={state.busy} title="이 셀의 질문과 결과를 정답으로 저장해, 나중에 에이전트가 같은 답을 내는지 검사합니다"
      onClick={()=>own ? add(own) : setState(s=>({...s, open:true}))}>평가 항목으로</button>
      : <form onSubmit={e=>{ e.preventDefault(); add(state.question); }}>
          <input value={state.question} maxLength={2000} placeholder="에이전트에게 물을 질문" aria-label="평가 질문" onChange={e=>setState(s=>({...s, question:e.target.value}))}/>
          <button type="submit" className="small primary-ghost" disabled={state.busy || !state.question.trim()}>저장</button>
          <button type="button" className="small" onClick={()=>setState(s=>({...s, open:false, message:''}))}>취소</button></form>}
    {state.message && <small role="status">{state.message}</small>}
  </span>;
}

export default function EvalSuite({analysisId, agent:defaultAgent, prefs}) {
  const [data,setData] = useState(null);
  const [agent,setAgent] = useState(defaultAgent);
  const [running,setRunning] = useState(null);     // {status, done:[...]}
  const [error,setError] = useState('');
  const [open,setOpen] = useState(null);
  const url = `/api/analyses/${analysisId}/evals`;
  useEffect(()=>{ json(url).then(setData).catch(e=>setError(e.message)); },[analysisId]);
  async function run() {
    setError(''); setRunning({status:'시작하는 중…', done:[]});
    try {
      const setting = prefs?.[agent] ?? {};
      const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'run', agent, model:agent === 'antigravity' ? undefined : setting.model || undefined, effort:agent === 'antigravity' ? undefined : setting.effort || undefined})});
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '', finished = null;
      for (;;) {
        const {done,value} = await reader.read(); if (done) break;
        buffer += decoder.decode(value,{stream:true}); let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0,at); buffer = buffer.slice(at+1); let e; try { e = JSON.parse(line); } catch { continue; }
          if (e.type === 'status') setRunning(r=>({...r, status:e.text}));
          if (e.type === 'item') setRunning(r=>({...r, done:[...r.done, e.result]}));
          if (e.type === 'run') finished = e.run;
          if (e.type === 'error') throw Error(e.message);
        }
      }
      if (!finished) throw Error('평가가 중간에 끊겼습니다.');
      setData(await json(url)); setOpen(finished.id);
    } catch (failure) { setError(failure.message); }
    finally { setRunning(null); }
  }
  async function remove(itemId) {
    try { setData(await json(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove', itemId})})); }
    catch (failure) { setError(failure.message); }
  }
  if (!data) return <p role="status">{error || '평가 항목을 읽는 중…'}</p>;
  const items = new Map(data.items.map(i=>[i.id, i]));
  return <div className="evals">
    <header className="evals-head"><h2>평가 <small>질문 {data.items.length}개</small></h2>
      <label className="evals-agent">에이전트 <select value={agent} disabled={Boolean(running)} onChange={e=>setAgent(e.target.value)}>
        {Object.entries(NAMES).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <small>{prefs?.[agent]?.model ? `모델 ${prefs[agent].model}` : '기본 모델'} · 입력줄에서 고른 설정</small>
      <button type="button" className="small primary-ghost" disabled={Boolean(running) || !data.items.length} onClick={run}>{running ? '평가 중…' : '전체 평가 실행'}</button></header>
    <p className="evals-help">셀의 <b>평가 항목으로</b>를 눌러 정답을 저장해 두면, 에이전트나 모델을 바꿨을 때 같은 질문에 같은 숫자를 내는지 한 번에 검사합니다. 질문마다 새 세션으로 묻고 노트북은 바꾸지 않습니다. 결과의 숫자가 정답의 숫자를 모두 포함하면 통과입니다.</p>
    {error && <p role="alert">{error}</p>}
    {running && <p role="status" className="evals-running">{running.status} · 끝난 질문 {running.done.length}/{data.items.length}</p>}
    {data.items.length === 0 ? <p className="evals-empty">아직 평가 항목이 없습니다. 노트북에서 결과가 맞는 셀의 <b>평가 항목으로</b>를 눌러 주세요.</p> :
      <table className="evals-items"><thead><tr><th>질문</th><th>정답 숫자</th><th>만든 때</th><th></th></tr></thead>
        <tbody>{data.items.map(i=><tr key={i.id}><td>{i.question}<small>{i.title}</small></td><td>{i.expected.length}개 <small>{i.expected.slice(0,4).join(', ')}{i.expected.length > 4 ? ' …' : ''}</small></td>
          <td><small>{when(i.createdAt)}</small></td><td><button type="button" className="link" disabled={Boolean(running)} onClick={()=>remove(i.id)} aria-label={'평가 항목 삭제: '+i.question}>삭제</button></td></tr>)}</tbody></table>}
    {data.runs.length > 0 && <section className="evals-runs" aria-label="평가 기록"><h3>평가 기록</h3>
      {data.runs.map(r=><details key={r.id} open={open === r.id} onToggle={e=>e.currentTarget.open && setOpen(r.id)}>
        <summary><AgentMark id={r.agent} size={16}/> {NAMES[r.agent]}{r.model ? ' · ' + r.model : ''} · {when(r.at)} · <b data-ok={r.passed === r.total}>{r.passed}/{r.total} 통과</b></summary>
        <ul>{r.results.map(x=>{ const i = items.get(x.itemId);
          return <li key={x.itemId} data-ok={x.ok}><b>{x.ok ? '통과' : '불일치'}</b> {i?.question ?? '(지운 항목)'}
            <small>정답 숫자 {x.matched}/{x.total} 일치 · {x.seconds}초{x.conditionsChanged ? ' · 정답을 만들 때와 파라미터·필터가 다름' : ''}</small>
            {x.error && <small role="alert">{x.error}</small>}
            {!x.ok && x.missing?.length > 0 && <small>결과에 없던 정답 숫자: {x.missing.join(', ')}</small>}
            {x.steps?.length > 0 && <details><summary>에이전트가 쓴 코드</summary>{x.steps.map((s,k)=><pre key={k}>{s.code}</pre>)}</details>}</li>; })}</ul>
      </details>)}</section>}
  </div>;
}
