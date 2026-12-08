'use client';

import Icon from './Icon';
import {useEffect, useState} from 'react';
import Link from 'next/link';
import LocalCsvPreview from './LocalCsvPreview';
import SampleData from './SampleData';

// Start screen: bring a CSV (or an example), then continue a recent analysis.
export default function HomeStart() {
  const [recent,setRecent] = useState(null);
  const [showHidden,setShowHidden] = useState(false);
  const [showAll,setShowAll] = useState(false);   // the list starts with the latest few
  const FIRST = 5;
  useEffect(()=>{
    const load = ()=>fetch('/api/analyses/recent',{cache:'no-store'}).then(r=>r.ok ? r.json() : []).then(setRecent).catch(()=>setRecent(list=>list ?? []));
    load();
    // While something is running in the background, keep the list fresh.
    const timer = setInterval(()=>setRecent(list=>{ if (list?.some(x=>x.running)) load(); return list; }), 3000);
    return ()=>clearInterval(timer);
  },[]);
  async function setHidden(id, hidden) {
    const r = await fetch('/api/analyses/recent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id, hidden})}).catch(()=>null);
    if (r?.ok) setRecent(list=>list.map(x=>x.id === id ? {...x, hidden} : x));
  }
  const visible = (recent ?? []).filter(x=>showHidden ? x.hidden : !x.hidden);
  const hiddenCount = (recent ?? []).filter(x=>x.hidden).length;
  return <div className="home-start">
    <div className="home-hero" role="region" aria-label="시작">
      <h1>데이터를 올리고, 말로 분석하세요</h1>
      <p>CSV를 고르면 에이전트가 SQL·Python 코드를 짜서 이 Mac에서 실행하고 차트·표·해석을 만듭니다. 그 결과에 2층 전문 에이전트(표 예측·앞날 예측·묶기·이상한 행·두 대상 비교, Timestral)를 붙이면 검증 수치와 함께 더 깊이 봅니다. 실행은 입력을 확인한 뒤에만 합니다.</p>
      <div className="home-actions"><SampleData className="home-sample"/></div>
      <LocalCsvPreview/>
    </div>
    <div className="home-recent" role="region" aria-label="최근 분석">
      <h2>최근 분석</h2>
      {recent === null ? <p><small>불러오는 중…</small></p> : visible.length === 0 ? <p><small>{showHidden ? '숨긴 분석이 없습니다.' : '아직 분석이 없습니다.'}</small></p>
        : <ul>{(showAll ? visible : visible.slice(0, FIRST)).map(item=><li key={item.id}><Link href={'/analysis/' + item.id} prefetch={false}>
          <b>{item.name}</b>
          <small>{item.rows.toLocaleString('ko-KR')}행{item.large ? ' · 큰 파일' : ''} · 분석 셀 {item.cells}개 · {String(item.createdAt ?? '').slice(0, 16)}{item.running ? <b className="recent-running"> · 분석 중…</b> : item.interrupted ? <b className="recent-interrupted"> · 중단된 분석 있음</b> : null}</small>
        </Link><button type="button" className="recent-hide" aria-label={(item.hidden ? '다시 보이기: ' : '목록에서 숨기기: ') + item.name}
          title={item.hidden ? '목록에 다시 보이기' : '목록에서 숨기기(삭제하지 않음)'} onClick={()=>setHidden(item.id, !item.hidden)}><Icon name={item.hidden ? 'undo' : 'x'} size={14}/></button></li>)}</ul>}
      {visible.length > FIRST && <p><button type="button" className="link" onClick={()=>setShowAll(v=>!v)}>
        {showAll ? `최근 ${FIRST}개만 보기` : `이전 분석 ${visible.length - FIRST}개 더 보기`}</button></p>}
      {(hiddenCount > 0 || showHidden) && <p><button type="button" className="link" onClick={()=>setShowHidden(v=>!v)}>
        {showHidden ? '최근 분석으로 돌아가기' : `숨긴 분석 ${hiddenCount}개 보기`}</button></p>}
    </div>
  </div>;
}
