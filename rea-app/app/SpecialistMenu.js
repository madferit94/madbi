'use client';

import {useEffect, useRef, useState, Fragment} from 'react';
import Icon from './Icon';

// Header: the second-layer specialists to choose from. Built-in ones (Timestral and the local
// statistics) put a request into the chat box; a custom model opens its run form.
const json = (url, init) => fetch(url,{cache:'no-store',...init}).then(async r=>{ const body = await r.json().catch(()=>null); if (!r.ok) throw Error(body?.error || '요청 실패'); return body; });
// Does a column fit what an input asks for (a date, a number, text)?
const fits = (c, want) => !want || (want === 'date' ? /DATE|TIMESTAMP/.test(c.type) : want === 'number' ? /INT|DOUBLE|DECIMAL|FLOAT|REAL/.test(c.type) : /VARCHAR/.test(c.type));
const currentAnalysis = () => /^\/analysis\/([a-f0-9-]{36})/.exec(window.location.pathname)?.[1] ?? null;

function RunForm({spec, analysisId, onClose, names = {}, cell = null, cells = [], preset = null, proposal = null}) {
  // What the specialist works on: the whole source, or the result of a cell that already cleaned and shaped the data.
  const [from,setFrom] = useState(cell ?? '');
  const usable = spec.builtin ? [] : cells;
  const [columns,setColumns] = useState(null);
  // preset: inputs worked out from the user's words in specialist mode; anything not given starts from the usual default.
  const [values,setValues] = useState(()=>Object.fromEntries(spec.inputs.map(i=>[i.key, preset?.[i.key] ?? i.default ?? ''])));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [code,setCode] = useState(null);
  const box = useRef(null);
  useEffect(()=>{ box.current?.showModal?.();
    const chosen = usable.find(c=>c.id === from);
    // A cell's columns come from its result on screen (number or text is judged from the values).
    const schema = chosen ? Promise.resolve({columns:chosen.columns.map((name,i)=>({name, type:chosen.rows.some(r=>typeof r[i] === 'number') ? 'DOUBLE' : chosen.rows.some(r=>/^\d{4}-\d{2}-\d{2}/.test(String(r[i] ?? ''))) ? 'DATE' : 'VARCHAR'}))})
      : json(`/api/analyses/${analysisId}/schema`);
    schema.then(s=>{ setColumns(s.columns);
      const names = s.columns.map(c=>c.name), used = new Set();
      // Columns start from the declared default when the table has it, else the first column of the wanted kind
      // that no earlier input took. A list of columns starts with every column of the wanted kind.
      setValues(v=>Object.fromEntries(spec.inputs.map(i=>{
        if (i.type === 'columns') { const given = Array.isArray(preset?.[i.key]) ? preset[i.key].filter(n=>names.includes(n)) : [];
          return [i.key, given.length ? given : i.optional ? [] : s.columns.filter(c=>fits(c, i.want)).map(c=>c.name).slice(0, 12)]; }
        if (i.type !== 'column') return [i.key, v[i.key]];
        // Switching tables keeps a choice the new table also has; otherwise it starts again from the preset or the declared default.
        const pick = names.includes(v[i.key]) ? v[i.key] : names.includes(preset?.[i.key]) ? preset[i.key] : names.includes(i.default) ? i.default
          : s.columns.find(c=>fits(c, i.want) && i.want && !used.has(c.name))?.name ?? '';
        used.add(pick); return [i.key, pick]; }))); }).catch(e=>setError(e.message)); },[from]);
  async function run(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const prefs = await json('/api/agents/prefs').catch(()=>null);
      const agent = prefs?.agent ?? 'codex', setting = prefs?.[agent] ?? {};
      const made = await json(`/api/analyses/${analysisId}/specialists`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:spec.id, inputs:values, ...(from ? {cell:from} : {}), agent, model:agent === 'antigravity' ? undefined : setting.model || undefined, effort:agent === 'antigravity' ? undefined : setting.effort || undefined})});
      // proposal: the chat proposal this form was opened from (‘직접 설정’), so the chat can mark it as run
      window.dispatchEvent(new CustomEvent('madbi:specialist-run',{detail:{run:made, ...(proposal ? {proposal} : {})}}));
      onClose();
    } catch (failure) { setError(failure.message); setBusy(false); }
  }
  const missing = spec.inputs.some(i=>!i.optional && (i.type === 'columns' ? !values[i.key]?.length : values[i.key] === '' || values[i.key] === undefined));
  return <dialog ref={box} className="specialist-dialog" aria-label={spec.name + ' 실행'} onClose={onClose}>
    <form onSubmit={run}>
      <header><b>{spec.name}</b><small>{spec.kind === 'model' ? '모델' : '계산'} · {spec.builtin ? '기본 제공' : `v${spec.version} · ${spec.origin === 'local' ? '이 Mac에 추가함' : '직접 설계한 모델'}`}</small></header>
      <p>{spec.summary}</p>
      <dl className="specialist-role">
        {spec.role && <><dt>담당</dt><dd>{spec.role}</dd></>}
        {spec.examples.length > 0 && <><dt>이런 질문</dt><dd>{spec.examples.map(e=>`“${e}”`).join(' · ')}</dd></>}
        {spec.out && <><dt>결과</dt><dd>{spec.out}</dd></>}
        {spec.check && <><dt>검증 기준</dt><dd>{spec.check}</dd></>}
        {spec.needs && <><dt>필요한 자료</dt><dd>{spec.needs}</dd></>}
        {spec.next.length > 0 && <><dt>다음에 볼 것</dt><dd>{spec.next.map(id=>names[id] ?? id).join(' → ')}</dd></>}
      </dl>
      {usable.length > 0 && <label className="specialist-from">쓸 자료
        <select value={from} disabled={busy} onChange={e=>setFrom(e.target.value)}>
          <option value="">원본 전체</option>{usable.map(c=><option key={c.id} value={c.id}>셀 {String(c.number).padStart(2,'0')} · {c.title} 의 결과</option>)}</select>
        <small>먼저 말로 전처리·분석한 셀이 있으면 그 결과를 넣을 수 있어요. 결과는 그 셀 바로 아래에 붙어요.</small></label>}
      <div className="specialist-inputs">{spec.inputs.map((i,n)=><Fragment key={i.key}>
        {i.group && i.group !== spec.inputs[n - 1]?.group && <h4 className="specialist-group">{i.group}</h4>}
        <label className={i.type === 'columns' ? 'is-wide' : undefined}><span>{i.label}{i.optional && <em> · 선택</em>}</span>
        {i.type === 'column' ? <select value={values[i.key]} disabled={busy || !columns} onChange={e=>setValues({...values, [i.key]:e.target.value})}>
            <option value="">열 선택…</option>{(columns ?? []).filter(c=>fits(c, i.want) || c.name === values[i.key]).map(c=><option key={c.name}>{c.name}</option>)}</select>
          : i.type === 'choice' ? <select value={values[i.key]} disabled={busy} onChange={e=>setValues({...values, [i.key]:e.target.value})}>{i.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
          : i.type === 'columns' ? <span className="specialist-columns">{(columns ?? []).filter(c=>fits(c, i.want)).map(c=><label key={c.name}><input type="checkbox" disabled={busy} checked={(values[i.key] ?? []).includes(c.name)}
              onChange={e=>setValues({...values, [i.key]:e.target.checked ? [...(values[i.key] ?? []), c.name] : values[i.key].filter(n=>n !== c.name)})}/> {c.name}</label>)}</span>
          : <input value={values[i.key]} disabled={busy} inputMode={i.type === 'number' ? 'decimal' : undefined} onChange={e=>setValues({...values, [i.key]:e.target.value})}/>}</label></Fragment>)}</div>
      {error && <div role="alert" className="specialist-error">{error.split(' / ').map((line,n)=><p key={n}>{line}</p>)}</div>}
      <div className="specialist-actions">
        <button type="submit" className="primary" disabled={busy || missing || !columns}>{busy ? '실행 · 해석 중…' : '실행하고 결과 셀 저장'}</button>
        <button type="button" disabled={busy} onClick={onClose}>닫기</button>
        {!spec.builtin && <button type="button" className="link small-link" onClick={()=>code === null ? json('/api/specialists?code=' + spec.id).then(r=>setCode(r.code)).catch(e=>setError(e.message)) : setCode(null)}>{code === null ? '계산 코드 보기' : '코드 접기'}</button>}
        <small>이 Mac에서 실행</small></div>
      {code !== null && <pre className="specialist-code">{code}</pre>}
    </form>
  </dialog>;
}

export default function SpecialistMenu({engines}) {
  const [open,setOpen] = useState(false);
  const [list,setList] = useState(null);
  const [chosen,setChosen] = useState(null);
  const [note,setNote] = useState('');
  const wrap = useRef(null);
  useEffect(()=>{ json('/api/specialists').then(setList).catch(()=>setList({builtin:[], custom:[]})); },[]);
  // Proposed in the chat: open that model's run form.
  // The notebook's cells with a result (the open analysis sends them): possible inputs for a custom model.
  const [cells,setCells] = useState([]);
  useEffect(()=>{ const take = e => { const d = e.detail; if (d?.analysisId !== currentAnalysis() || !Array.isArray(d.runs)) return;
      setCells(d.runs.map((r,i)=>({r,i})).filter(({r})=>r.kind !== 'note' && r.result?.rows?.length && !r.custom).map(({r,i})=>({id:r.id, number:i+1, title:String(r.title ?? '').slice(0, 40), columns:r.result.columns, rows:r.result.rows.slice(0, 50)}))); };
    window.addEventListener('madbi:runs', take); return ()=>window.removeEventListener('madbi:runs', take); },[]);
  useEffect(()=>{ const take = e => { const spec = list?.custom.find(s=>s.id === e.detail?.id), analysisId = currentAnalysis(); if (spec && analysisId) setChosen({spec, analysisId, cell:e.detail.cell ?? null, preset:e.detail.inputs ?? null, stamp:e.detail.inputs ? Date.now() : 0, proposal:e.detail.proposal ?? null}); };
    window.addEventListener('madbi:specialist-open', take); return ()=>window.removeEventListener('madbi:specialist-open', take); },[list]);
  useEffect(()=>{ if (!open) return; const away = e => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away); return ()=>document.removeEventListener('mousedown', away); },[open]);
  function pick(spec) {
    const analysisId = currentAnalysis();
    if (!analysisId || !document.querySelector('.ai-analysis')) return setNote('분석을 연 뒤에 고를 수 있습니다.');
    setOpen(false); setNote('');
    setChosen({spec, analysisId});   // built-in and custom alike: check the inputs, then run
  }
  // The number on the button counts what is listed at first sight: the designed models and the pretrained one.
  const count = (list?.custom.length ?? 0) + (list?.builtin.some(s=>s.id === 'timestral') ? 1 : 0);
  return <span className="specialist-menu" ref={wrap}>
    <button type="button" className="specialist-menu-button" aria-expanded={open} aria-haspopup="listbox" onClick={()=>setOpen(!open)}
      title="2층 전문 에이전트 고르기">전문 에이전트{count ? ` ${count}` : ''} <Icon name="chevron-down" size={12}/></button>
    {open && <div className="specialist-menu-list" role="listbox" aria-label="전문 에이전트">
      {list?.custom.length > 0 && <><small>직접 설계한 모델</small>
        {list.custom.map(s=><button type="button" role="option" aria-selected="false" key={s.id} onClick={()=>pick(s)}><b>{s.name}</b><span>{s.role || s.summary}</span></button>)}</>}
      <small>사전학습 모델</small>
      {(list?.builtin ?? []).filter(s=>s.id === 'timestral').map(s=><button type="button" role="option" aria-selected="false" key={s.id} onClick={()=>pick(s)}>
        <b>{s.name}<em>{engines?.timestral ? ' · 로컬 준비됨' : ' · 없음'}</em></b><span>{s.summary}</span></button>)}
      {/* The six textbook calculations stay available but folded: they are not what the user came to choose between. */}
      <details className="specialist-menu-basic"><summary>기본 통계 {(list?.builtin ?? []).filter(s=>s.id !== 'timestral').length}가지</summary>
        {(list?.builtin ?? []).filter(s=>s.id !== 'timestral').map(s=><button type="button" role="option" aria-selected="false" key={s.id} onClick={()=>pick(s)}>
          <b>{s.name}</b><span>{s.summary}</span></button>)}</details>
      {note && <p role="status">{note}</p>}
      <p><small>고르면 입력을 확인하는 창이 뜨고, 승인하면 이 Mac에서 실행해 결과를 새 셀로 저장합니다.</small></p>
    </div>}
    {chosen && <RunForm key={chosen.spec.id + (chosen.cell ?? '') + (chosen.stamp ?? '')} preset={chosen.preset ?? null} proposal={chosen.proposal ?? null} spec={chosen.spec} analysisId={chosen.analysisId} cell={chosen.cell ?? null} cells={cells} names={Object.fromEntries((list?.custom ?? []).map(s=>[s.id, s.name]))} onClose={()=>setChosen(null)}/>}
  </span>;
}
