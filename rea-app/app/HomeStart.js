'use client';

import Icon from './Icon';
import {useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import LocalCsvPreview from './LocalCsvPreview';
import SampleData from './SampleData';
import {notifyAnalysisLists, useAnalysisList} from './useAnalysisList';

// Start screen: bring a CSV (or an example), then continue a recent analysis.
export default function HomeStart() {
  const {items:recent, error:loadError} = useAnalysisList('/api/analyses/recent', true);
  const [showHidden,setShowHidden] = useState(false);
  const [showDeleted,setShowDeleted] = useState(false);
  // Right click on an analysis: a small menu at the pointer. Deleting asks once more in the menu itself
  // (the app's web view does not show window.confirm), and a deleted analysis can be brought back.
  const [menu,setMenu] = useState(null);          // {item, x, y, confirm}
  const [notice,setNotice] = useState(null);      // {item} just deleted
  const [actionError,setActionError] = useState('');
  const menuBox = useRef(null);
  useEffect(()=>{ if (!menu) return;
    const away = e => { if (!menuBox.current?.contains(e.target)) setMenu(null); };
    const key = e => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('mousedown', away); window.addEventListener('keydown', key); window.addEventListener('scroll', away, true);
    return ()=>{ window.removeEventListener('mousedown', away); window.removeEventListener('keydown', key); window.removeEventListener('scroll', away, true); }; },[menu]);
  useEffect(()=>{ if (!notice || actionError) return; const t = setTimeout(()=>setNotice(null), 12000); return ()=>clearTimeout(t); },[notice,actionError]);
  async function setDeleted(item, deleted) {
    const r = await fetch('/api/analyses/recent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:item.id, deleted})}).catch(()=>null);
    if (!r?.ok) {
      setActionError(deleted ? '분석을 지우지 못했습니다. 다시 시도해 주세요.' : '분석을 되살리지 못했습니다. 다시 시도해 주세요.');
      return;
    }
    setActionError('');
    setMenu(null);
    if (deleted) setNotice({item});
    else setNotice(previous => previous?.item.id === item.id ? null : previous);
    notifyAnalysisLists();
  }
  const [showAll,setShowAll] = useState(false);   // the list starts with the latest few
  const FIRST = 5;
  async function setHidden(id, hidden) {
    const r = await fetch('/api/analyses/recent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id, hidden})}).catch(()=>null);
    if (r?.ok) notifyAnalysisLists();
  }
  const kept = (recent ?? []).filter(x=>!x.deleted);
  const visible = showDeleted ? (recent ?? []).filter(x=>x.deleted) : kept.filter(x=>showHidden ? x.hidden : !x.hidden);
  const hiddenCount = kept.filter(x=>x.hidden).length;
  const deletedCount = (recent ?? []).filter(x=>x.deleted).length;
  return <div className="home-start">
    <div className="home-hero" role="region" aria-label="시작">
      <h1>데이터를 올리고, 말로 분석하세요</h1>
      <p>CSV를 고르면 에이전트가 SQL·Python 코드를 짜서 이 Mac에서 실행하고 차트·표·해석을 만듭니다. 그 결과에 2층 전문 에이전트(표 예측·앞날 예측·묶기·이상한 행·두 대상 비교, Timestral)를 붙이면 검증 수치와 함께 더 깊이 봅니다. 실행은 입력을 확인한 뒤에만 합니다.</p>
      <div className="home-actions"><SampleData className="home-sample"/></div>
      <LocalCsvPreview/>
    </div>
    <div className="home-recent" role="region" aria-label="최근 분석">
      <h2>최근 분석</h2>
      {showDeleted && <p className="recent-note"><small>지운 분석은 목록·검색·‘기존 원본에서’에 나오지 않습니다. 파일은 그대로 남아 있어 되살릴 수 있습니다.</small></p>}
      {loadError && <p role="alert">{loadError}</p>}
      {recent === null ? !loadError && <p><small>불러오는 중…</small></p> : visible.length === 0 ? <p><small>{showDeleted ? '지운 분석이 없습니다.' : showHidden ? '숨긴 분석이 없습니다.' : '아직 분석이 없습니다.'}</small></p>
        : <ul>{(showAll ? visible : visible.slice(0, FIRST)).map(item=><li key={item.id} className={item.deleted ? 'is-deleted' : undefined}
          onContextMenu={e=>{ e.preventDefault(); setMenu({item, x:e.clientX, y:e.clientY, confirm:false}); }}>{item.deleted ? <div className="recent-dead">
          <b>{item.name}</b><small>{item.rows.toLocaleString('ko-KR')}행 · 분석 셀 {item.cells}개 · {String(item.createdAt ?? '').slice(0, 16)}</small></div> : <Link href={'/analysis/' + item.id} prefetch={false}>
          <b>{item.name}</b>
          <small>{item.rows.toLocaleString('ko-KR')}행{item.large ? ' · 큰 파일' : ''} · 분석 셀 {item.cells}개 · {String(item.createdAt ?? '').slice(0, 16)}{item.running ? <b className="recent-running"> · 분석 중…</b> : item.interrupted ? <b className="recent-interrupted"> · 중단된 분석 있음</b> : null}</small>
        </Link>}{item.deleted ? <button type="button" className="recent-hide" aria-label={'되살리기: ' + item.name} title="지운 분석 되살리기"
          onClick={()=>setDeleted(item, false)}><Icon name="undo" size={14}/></button>
          : <button type="button" className="recent-hide" aria-label={(item.hidden ? '다시 보이기: ' : '목록에서 숨기기: ') + item.name}
          title={(item.hidden ? '목록에 다시 보이기' : '목록에서 숨기기(삭제하지 않음)') + ' · 오른쪽 클릭: 삭제'} onClick={()=>setHidden(item.id, !item.hidden)}><Icon name={item.hidden ? 'undo' : 'x'} size={14}/></button>}</li>)}</ul>}
      {visible.length > FIRST && <p><button type="button" className="link" onClick={()=>setShowAll(v=>!v)}>
        {showAll ? `최근 ${FIRST}개만 보기` : `이전 분석 ${visible.length - FIRST}개 더 보기`}</button></p>}
      {!showDeleted && (hiddenCount > 0 || showHidden) && <p><button type="button" className="link" onClick={()=>setShowHidden(v=>!v)}>
        {showHidden ? '최근 분석으로 돌아가기' : `숨긴 분석 ${hiddenCount}개 보기`}</button></p>}
      {(deletedCount > 0 || showDeleted) && <p><button type="button" className="link" onClick={()=>{ setShowDeleted(v=>!v); setShowHidden(false); }}>
        {showDeleted ? '최근 분석으로 돌아가기' : `지운 분석 ${deletedCount}개 보기`}</button></p>}
      {menu && <div className="recent-menu" role="menu" ref={menuBox} style={{left:Math.min(menu.x, window.innerWidth - 240), top:Math.min(menu.y, window.innerHeight - 140)}}>
        <b title={menu.item.name}>{menu.item.name}</b>
        {menu.item.deleted ? <button type="button" role="menuitem" onClick={()=>setDeleted(menu.item, false)}>되살리기</button>
          : !menu.confirm ? <button type="button" role="menuitem" className="danger" onClick={()=>setMenu(m=>({...m, confirm:true}))}>분석 삭제…</button>
          : <><small>이 분석을 목록에서 지울까요? ‘지운 분석’에서 되살릴 수 있습니다.</small>
            <span className="recent-menu-actions"><button type="button" role="menuitem" className="danger" autoFocus onClick={()=>setDeleted(menu.item, true)}>삭제</button>
              <button type="button" role="menuitem" onClick={()=>setMenu(null)}>취소</button></span></>}
      </div>}
      {(notice || actionError) && <div className="undo-bar recent-undo" role={actionError ? 'alert' : 'status'}>
        {actionError || `‘${notice.item.name}’ 분석을 지웠습니다.`}
        {notice && <button type="button" className="small" onClick={()=>setDeleted(notice.item, false)}>되돌리기</button>}
        <button type="button" className="link" aria-label="알림 닫기" onClick={()=>{setNotice(null);setActionError('');}}>닫기</button></div>}
    </div>
  </div>;
}
