'use client';

import {useEffect, useState} from 'react';

// ‘버전’ menu next to the tabs: save the notebook as a named version, restore one.
// Restoring keeps the state just before as an automatic version, so it can be undone.
const json = async (url, init) => { const r = await fetch(url,{cache:'no-store',...init}); const b = await r.json().catch(()=>null);
  if (!r.ok) throw Error(b?.error || '요청을 처리하지 못했습니다.'); return b; };
const when = ms => new Date(ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export default function Snapshots({analysisId}) {
  const [open,setOpen] = useState(false);
  const [list,setList] = useState(null);
  const [name,setName] = useState('');
  const [confirm,setConfirm] = useState(null);
  const [state,setState] = useState({busy:false, message:''});
  const url = `/api/analyses/${analysisId}/snapshots`;
  const post = body => json(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  useEffect(()=>{ if (open) json(url).then(setList).catch(e=>setState({busy:false, message:e.message})); },[open, analysisId]);
  async function run(task, done) {
    setState({busy:true, message:''});
    try { const r = await task(); setList(await json(url)); setState({busy:false, message:done(r)}); }
    catch (failure) { setState({busy:false, message:failure.message}); }
  }
  async function restore(s) {
    setState({busy:true, message:''});
    try {
      await post({action:'restore', snapshotId:s.id});
      // The restored notebook is a saved one: it opens as ‘저장됨’.
      try { window.localStorage.removeItem('madbi-saved-' + analysisId); } catch {}
      // Cells, parameters, filters and extra tables all change: load the analysis again.
      window.location.reload();
    } catch (failure) { setState({busy:false, message:failure.message}); setConfirm(null); }
  }
  return <details className="export-menu snapshot-menu" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>버전 {list?.length ? `(${list.length})` : ''}</summary>
    <div className="export-menu-list snapshot-list" role="group" aria-label="버전 기록">
      <form className="snapshot-new" onSubmit={e=>{ e.preventDefault(); run(()=>post({action:'create', name}), r=>{ setName(''); return `‘${r.name}’ 저장함 · 셀 ${r.cells}개`; }); }}>
        <input value={name} maxLength={80} placeholder="버전 이름 (예: 11월 보고 전)" aria-label="버전 이름" disabled={state.busy} onChange={e=>setName(e.target.value)}/>
        <button type="submit" className="small primary-ghost" disabled={state.busy}>지금 상태 저장</button>
      </form>
      <small className="snapshot-help">셀·결과·차트·표 도구·대시보드 선택·파라미터·필터를 저장합니다. 원본 파일은 그대로입니다.</small>
      {state.message && <small role="status" className="snapshot-message">{state.message}</small>}
      {list === null ? <small>불러오는 중…</small> : list.length === 0 ? <small>아직 저장한 버전이 없습니다.</small> :
        <ul className="snapshot-items">{list.map(s=><li key={s.id}>
          <div><b>{s.name}</b>{s.auto && <span className="snapshot-auto">자동</span>}
            {s.replacedBy && <small>‘{s.replacedBy}’ 저장본으로 바꾸기 직전의 상태</small>}
            <small>{when(s.createdAt)} · 셀 {s.cells}개{s.notes ? ` · 메모 ${s.notes}개` : ''}{s.titles?.length ? ' · ' + s.titles.slice(0,3).join(', ') : ''}</small></div>
          {confirm === s.id ? <span className="snapshot-confirm"><small>지금 노트북을 이 버전으로 바꿉니다. 지금 상태는 자동으로 저장됩니다.</small>
              <button type="button" className="small primary-ghost" disabled={state.busy} onClick={()=>restore(s)}>복원</button>
              <button type="button" className="small" disabled={state.busy} onClick={()=>setConfirm(null)}>취소</button></span>
            : <span className="snapshot-actions"><button type="button" className="small" disabled={state.busy} onClick={()=>setConfirm(s.id)}>복원…</button>
              <button type="button" className="link" disabled={state.busy} aria-label={'버전 삭제: '+s.name}
                onClick={()=>run(()=>post({action:'delete', snapshotId:s.id}), ()=>`‘${s.name}’ 삭제함`)}>삭제</button></span>}
        </li>)}</ul>}
    </div>
  </details>;
}
