'use client';

import {useEffect, useState} from 'react';
import {Markdown} from './Markdown';

// MadBI wiki: definitions, metrics, notes and saved analyses that the agents
// read as context. Pages are Markdown files in release/wiki (omw/Obsidian layout).
const TYPES = {concept:'개념', metric:'지표 정의', analysis:'분석 기록', note:'메모'};
const json = (url, init) => fetch(url,{cache:'no-store',...init}).then(async r=>{
  const body = await r.json().catch(()=>null);
  if (!r.ok) throw Error(body?.error || '요청 실패');
  return body;
});

const blankPage = () => ({slug:null, title:'', type:'metric', tags:[], body:''});

export default function WikiView({openSlug, onClose}) {
  const [pages,setPages] = useState([]);
  const [query,setQuery] = useState('');
  const [type,setType] = useState('');
  const [page,setPage] = useState(null);
  const [draft,setDraft] = useState(null);
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const refresh = ()=>json('/api/wiki').then(setPages).catch(e=>setError(e.message));
  useEffect(()=>{ refresh(); },[]);
  async function open(slug) {
    setError('');
    try { const found = await json('/api/wiki/' + encodeURIComponent(slug)); setPage(found); setDraft(null); }
    catch (e) { setError(e.message); }
  }
  useEffect(()=>{ if (openSlug) open(openSlug); },[openSlug]);
  const [checked,setChecked] = useState(false);
  useEffect(()=>setChecked(false),[page]);
  async function approve() {
    setSaving(true); setError('');
    try {
      setPage(await json('/api/wiki/' + encodeURIComponent(page.slug),{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'approve',key:page.evidence.key,revision:page.revision})}));
      refresh();
    } catch(e) { setError(e.message); }
    finally { setSaving(false); }
  }
  async function save() {
    setSaving(true); setError('');
    try {
      const body = {...draft, tags: typeof draft.tags === 'string' ? draft.tags.split(',') : draft.tags};
      const saved = draft.slug ? await json('/api/wiki/' + encodeURIComponent(draft.slug),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
        : await json('/api/wiki',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      setPage(saved); setDraft(null); refresh();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }
  // Inline confirmation: window.confirm does not open in the Mac app's web view.
  const [confirming,setConfirming] = useState(false);
  useEffect(()=>setConfirming(false),[page?.slug]);
  async function remove() {
    if (!page) return;
    setConfirming(false);
    await json('/api/wiki/' + encodeURIComponent(page.slug),{method:'DELETE'}).catch(()=>{});
    setPage(null); refresh();
  }
  const q = query.trim().toLowerCase();
  const shown = pages.filter(p=>(!type || p.type === type) && (!q || (p.title + ' ' + p.tags.join(' ') + ' ' + p.excerpt).toLowerCase().includes(q)));

  return <section className="wiki-view" aria-label="위키">
    <header className="wiki-head">
      <div><h1>위키</h1><small>지표 정의·개념·메모·저장한 분석. 에이전트가 질문과 관련된 페이지를 자동으로 참고합니다.</small></div>
      <button type="button" className="primary" onClick={()=>{ setPage(null); setDraft(blankPage()); }}>새 페이지</button>
      {onClose && <button type="button" onClick={onClose}>분석으로 돌아가기</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    <div className="wiki-layout">
      <aside className="wiki-list">
        <input type="search" placeholder="검색" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="wiki-types">{[['','전체'],...Object.entries(TYPES)].map(([id,label])=>
          <button type="button" key={id || 'all'} aria-pressed={type === id} onClick={()=>setType(id)}>{label}</button>)}</div>
        {shown.length === 0 && <p><small>{pages.length ? '맞는 페이지가 없습니다.' : '아직 페이지가 없습니다. 지표 정의부터 적어 두면 분석할 때 에이전트가 그 정의를 따릅니다.'}</small></p>}
        <ul>{shown.map(p=><li key={p.slug}><button type="button" aria-current={page?.slug === p.slug || undefined} onClick={()=>open(p.slug)}>
          <b>{p.title}</b><small>{p.status && p.status + ' · '}{TYPES[p.type]}{p.tags.length ? ' · ' + p.tags.join(', ') : ''}</small><small>{p.excerpt}</small></button></li>)}</ul>
      </aside>
      <article className="wiki-page">
        {draft ? <div className="wiki-editor">
          <input className="wiki-title" placeholder="제목 (예: 순매출)" value={draft.title} onChange={e=>setDraft({...draft, title:e.target.value})}/>
          <div className="wiki-meta">
            <label>종류 <select value={draft.type} onChange={e=>setDraft({...draft, type:e.target.value})}>
              {Object.entries(TYPES).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
            <label>태그 <input value={Array.isArray(draft.tags) ? draft.tags.join(', ') : draft.tags} placeholder="쉼표로 구분"
              onChange={e=>setDraft({...draft, tags:e.target.value})}/></label>
          </div>
          <textarea rows={18} value={draft.body} spellCheck={false}
            placeholder={'Markdown으로 작성합니다.\n예)\n순매출 = 매출 - 환불 - 할인\n- 주 단위는 월요일 시작\n- 취소 주문은 제외\n다른 페이지 연결: [[페이지-이름]]'}
            onChange={e=>setDraft({...draft, body:e.target.value})}/>
          <div className="wiki-actions"><button type="button" className="primary" disabled={saving || !draft.title.trim()} onClick={save}>{saving ? '저장 중…' : '저장'}</button>
            <button type="button" onClick={()=>setDraft(null)}>취소</button></div>
        </div> : page ? <>
          <div className="wiki-page-head"><div><small>{TYPES[page.type]}{page.tags.length ? ' · ' + page.tags.join(', ') : ''} · {new Date(page.updated).toLocaleString('ko-KR')}</small>
            <h2>{page.title}</h2></div>
            {/^madbi:analysis\/[a-f0-9-]{36}/.test(page.source ?? '') && <a className="small-link" href={'/analysis/' + page.source.slice(15, 51)} title="이 페이지를 만든 분석을 엽니다">분석 열기 →</a>}
            <button type="button" onClick={()=>setDraft({...page})}>편집</button>{confirming ? <span className="wiki-confirm">정말 삭제할까요? <button type="button" className="danger" onClick={remove}>삭제</button>
              <button type="button" onClick={()=>setConfirming(false)}>취소</button></span>
              : <button type="button" onClick={()=>setConfirming(true)}>삭제</button>}</div>
          {page.status && <section aria-label="근거 검토"><strong>{page.status}</strong>
            {page.status === '오래됨' && <p>원본 또는 계산 결과가 바뀌었거나 근거를 열 수 없습니다. 분석에서 결과를 확인하고 새 초안을 저장해 주세요.</p>}
            {page.evidence && <details><summary>현재 근거 보기 · {page.evidence.title} ({page.evidence.rows}행)</summary>
              <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{page.evidence.detail}</pre>
              {page.status === '미검증' && <><label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> 근거와 초안 내용을 대조했습니다</label>
                <button type="button" disabled={!checked || saving} onClick={approve}>초안 승인</button></>}
            </details>}</section>}
          <Markdown text={page.body} onLink={open}/>
        </> : <p className="wiki-empty"><small>왼쪽에서 페이지를 고르거나 ‘새 페이지’를 눌러 주세요. 분석 셀의 ‘위키에 저장’으로도 페이지가 만들어집니다.</small></p>}
      </article>
    </div>
  </section>;
}
