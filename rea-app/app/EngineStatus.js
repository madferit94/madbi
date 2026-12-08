'use client';

import {useEffect, useState} from 'react';
import SpecialistMenu from './SpecialistMenu';

// Header status like the design: signed-in agents and the local specialist.
const NAMES = {codex:'Codex', claude:'Claude Code', antigravity:'Antigravity'};
export default function EngineStatus({className}) {
  const [agents,setAgents] = useState(null);
  const [engines,setEngines] = useState(null);
  useEffect(()=>{
    const load = ()=>{
      fetch('/api/agents/status',{cache:'no-store'}).then(r=>r.ok ? r.json() : null).then(setAgents).catch(()=>setAgents(null));
      fetch('/api/engines',{cache:'no-store'}).then(r=>r.ok ? r.json() : null).then(setEngines).catch(()=>setEngines(null));
    };
    load(); const t = setInterval(load, 60000); return ()=>clearInterval(t);
  },[]);
  if (!agents && !engines) return null;
  const ready = agents ? Object.entries(agents).filter(([,a])=>a.signedIn) : [];
  const title = [...Object.entries(agents ?? {}).map(([id,a])=>`${NAMES[id]}: ${!a.installed ? '설치 안 됨' : a.signedIn ? '로그인됨' : a.signedIn === false ? '로그인 필요' : '확인 전'}`),
    `Timestral: ${engines?.timestral ? '로컬 준비됨' : '없음'}`, `분석 Python(pandas): ${engines?.analysisPython ? '준비됨' : '기본 환경 사용'}`, '로컬 전문 에이전트: 이상치 탐지 · 통계 검정 · 상관 분석(항상 사용 가능)'].join('\n');
  return <span className={className} title={title} role="status">
    <i className={'status-dot' + (ready.length ? '' : ' is-off')}/>
    <span className="status-text">{ready.length ? ready.map(([id])=>NAMES[id]).join(' · ') + ' 연결됨' : '에이전트 미연결'}</span>
    <span className="status-sep">|</span><SpecialistMenu engines={engines}/>
  </span>;
}
