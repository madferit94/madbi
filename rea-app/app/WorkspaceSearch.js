'use client';
import {useRef,useState} from 'react';
import Icon from './Icon';

export default function WorkspaceSearch({className,onWiki}) {
  const dialog=useRef(null), request=useRef(null);
  const [query,setQuery]=useState('');
  const [hits,setHits]=useState(null);
  const [shown,setShown]=useState(30);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  function reset() {
    request.current?.abort(); request.current=null;
    setBusy(false); setHits(null); setError(''); setShown(30);
  }
  async function search(event) {
    event.preventDefault(); reset();
    if (!query.trim()) return;
    const current=new AbortController(); request.current=current; setBusy(true);
    try {
      const res=await fetch('/api/search?q='+encodeURIComponent(query.trim()),{cache:'no-store',signal:current.signal});
      const rows=await res.json();
      if (!res.ok) throw Error(rows.error);
      if (!current.signal.aborted) setHits(rows);
    } catch(e) { if (!current.signal.aborted) setError(e.message); }
    finally { if (request.current===current) setBusy(false); }
  }
  return <><button type="button" className={className} aria-label="전체 검색" title="전체 검색" onClick={()=>dialog.current.showModal()}><Icon name="search"/></button>
    <dialog ref={dialog} className="workspace-search" onClose={reset} aria-label="전체 검색">
      <header><h2>전체 검색</h2><button type="button" aria-label="검색 닫기" onClick={()=>dialog.current.close()}><Icon name="x"/></button></header>
      <form onSubmit={search}><input autoFocus type="search" aria-label="검색어" maxLength={200} value={query}
        placeholder="분석 이름, 셀·메모, 보고서, 위키 검색" onChange={e=>{reset();setQuery(e.target.value);}}/>
        <button className="primary" disabled={!query.trim() || busy}>{busy?'검색 중…':'검색'}</button></form>
      {error && <p role="alert">{error}</p>}
      {hits && <><p role="status">{hits.length ? '검색 결과 '+hits.length+'개' : '일치하는 결과가 없습니다.'}</p>
        <ul>{hits.slice(0,shown).map(h=>{
          const label=<><small>{[h.kind,h.location].filter(Boolean).join(' · ')}</small><strong>{h.title}</strong><span>{h.snippet}</span></>;
          return <li key={h.kind+h.target}>{h.kind==='위키' ? <button type="button" onClick={()=>{dialog.current.close();onWiki(h.target);}}>{label}</button>
            : <a href={h.target}>{label}</a>}</li>;
        })}</ul>{shown<hits.length && <button type="button" onClick={()=>setShown(shown+30)}>더 보기</button>}</>}
    </dialog></>;
}
