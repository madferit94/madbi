'use client';

import {COMPACT_CHOICES, DECIMAL_CHOICES} from '../lib/number-format.mjs';
import {PALETTES, PALETTE_PREVIEW} from '../lib/chart-colors.mjs';
import {useEffect, useRef, useState} from 'react';

// App settings (opened from the header gear): look, analysis defaults, connections, storage.
const AGENTS = {codex:'Codex', claude:'Claude Code', antigravity:'Antigravity'};
const THEMES = [['system','시스템'], ['light','라이트'], ['dark','다크']];
const size = bytes => bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(1) + 'GB' : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB';
const get = url => fetch(url,{cache:'no-store'}).then(r=>r.ok ? r.json() : null).catch(()=>null);
const send = (url, method, body) => fetch(url,{method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
  .then(async r=>({ok:r.ok, body:await r.json().catch(()=>null)})).catch(()=>({ok:false, body:null}));

export default function SettingsPanel({onClose, layout, onLayout}) {
  const box = useRef(null);
  const [theme,setTheme] = useState('system');
  const [settings,setSettings] = useState(null);
  const [info,setInfo] = useState(null);
  const [prefs,setPrefs] = useState(null);
  const [agents,setAgents] = useState(null);
  const [engines,setEngines] = useState(null);
  const [hidden,setHidden] = useState(null);
  const [note,setNote] = useState('');
  const [confirmTrash,setConfirmTrash] = useState(false);
  useEffect(()=>{
    box.current?.focus();
    const key = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    try { const saved = localStorage.getItem('madbi-theme'); if (saved === 'light' || saved === 'dark') setTheme(saved); } catch {}
    get('/api/settings?info=1').then(r=>{ setSettings(r?.settings ?? {exploreCount:4}); setInfo(r?.info ?? null); });
    get('/api/agents/prefs').then(p=>setPrefs(p ?? {}));
    get('/api/agents/status').then(setAgents);
    get('/api/engines').then(setEngines);
    get('/api/analyses/recent').then(list=>setHidden(Array.isArray(list) ? list.filter(x=>x.hidden && !x.deleted) : []));
    return ()=>window.removeEventListener('keydown', key);
  },[onClose]);

  useEffect(()=>{
    if (!info?.wikiIndexPending) return;
    let open = true;
    const timer = setTimeout(async ()=>{
      const status = await get('/api/settings?wikiIndex=1');
      if (open && status) setInfo(current=>({...current, ...status}));
    }, 1500);
    return ()=>{ open = false; clearTimeout(timer); };
  }, [info]);

  function chooseTheme(value) {
    setTheme(value);
    try { value === 'system' ? localStorage.removeItem('madbi-theme') : localStorage.setItem('madbi-theme', value); } catch {}
    if (value === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = value;
  }
  async function save(patch) {
    setSettings(s=>({...s, ...patch}));
    const r = await send('/api/settings','PUT',patch);
    if (r.ok) { setSettings(r.body.settings); window.dispatchEvent(new CustomEvent('madbi:settings',{detail:r.body.settings})); }
    else setNote('설정을 저장하지 못했습니다.');
  }
  async function chooseAgent(agent) {
    const next = {...prefs, agent};
    setPrefs(next);
    const r = await send('/api/agents/prefs','PUT',next);
    if (r.ok) window.dispatchEvent(new CustomEvent('madbi:default-agent',{detail:agent})); else setNote('기본 에이전트를 저장하지 못했습니다.');
  }
  async function maintain(action, done) {
    setNote('');
    const r = await send('/api/settings','POST',{action});
    if (r.ok) { setInfo(r.body.info); setNote(done(r.body.removed)); } else setNote(r.body?.error || '실행하지 못했습니다.');
    setConfirmTrash(false);
  }
  async function unhide(id) {
    const r = await send('/api/analyses/recent','POST',{id, hidden:false});
    if (r.ok) setHidden(list=>list.filter(x=>x.id !== id));
  }
  const state = a => !a ? '확인 중' : !a.installed ? '설치 안 됨' : a.signedIn ? '로그인됨' : a.signedIn === false ? '로그인 필요' : '확인 전';
  const narrowed = Boolean(layout?.rail || layout?.dock || layout?.railHidden);

  return <div className="help-backdrop" onClick={onClose}>
    <section className="help-panel settings-panel" role="dialog" aria-modal="true" aria-label="MadBI 설정" tabIndex={-1} ref={box} onClick={e=>e.stopPropagation()}>
      <header><h2>설정</h2><button type="button" className="small" onClick={onClose}>닫기</button></header>

      <h3>화면</h3>
      <div className="setting-row"><span>테마</span>
        <span className="segmented" role="radiogroup" aria-label="화면 테마">{THEMES.map(([value,label])=>
          <button type="button" key={value} role="radio" aria-checked={theme === value} onClick={()=>chooseTheme(value)}>{label}</button>)}</span></div>
      <div className="setting-row"><span>칸 배치<small>왼쪽 목록·대화 칸 너비와 목록 숨김</small></span>
        <button type="button" className="small" disabled={!narrowed} onClick={()=>onLayout({rail:null, dock:null, railHidden:null}, true)}>{narrowed ? '기본값으로 되돌리기' : '기본값 사용 중'}</button></div>

      <h3>분석</h3>
      <div className="setting-row"><span>기본 에이전트<small>분석 입력줄과 대화 칸이 처음에 고르는 에이전트</small></span>
        <span className="segmented" role="radiogroup" aria-label="기본 에이전트">{Object.entries(AGENTS).map(([id,label])=>
          <button type="button" key={id} role="radio" aria-checked={(prefs?.agent ?? 'codex') === id} disabled={!prefs} onClick={()=>chooseAgent(id)}>{label}</button>)}</span></div>
      <div className="setting-row"><span>자동 탐색 질문 수<small>‘자동 탐색’이 한 번에 만드는 셀 수(많을수록 오래 걸리고 사용량이 늘어남)</small></span>
        <span className="segmented" role="radiogroup" aria-label="자동 탐색 질문 수">{[2,3,4,5].map(n=>
          <button type="button" key={n} role="radio" aria-checked={settings?.exploreCount === n} disabled={!settings} onClick={()=>save({exploreCount:n})}>{n}개</button>)}</span></div>
      <h3>숫자 표시</h3>
      <div className="setting-row"><span>소수 자릿수<small>표·숫자 카드·차트 값에 보이는 자릿수(계산 값은 그대로). 열마다 따로 정하려면 셀의 ‘표 도구 → 숫자 형식’</small></span>
        <span className="segmented" role="radiogroup" aria-label="소수 자릿수">{DECIMAL_CHOICES.map(d=>
          <button type="button" key={d} role="radio" aria-checked={(settings?.numberDecimals ?? 'auto') === d} disabled={!settings} onClick={()=>save({numberDecimals:d})}>{d === 'auto' ? '자동' : d}</button>)}</span></div>
      <div className="setting-row"><span>차트의 큰 수<small>차트 위 값과 축의 큰 수를 줄여 쓰는 방식(표는 항상 전체 숫자)</small></span>
        <span className="segmented" role="radiogroup" aria-label="차트의 큰 수">{COMPACT_CHOICES.map(([key,example])=>
          <button type="button" key={key} role="radio" aria-checked={(settings?.chartCompact ?? 'k') === key} disabled={!settings} onClick={()=>save({chartCompact:key})}>{example}</button>)}</span></div>
      <div className="setting-row is-stacked"><span>차트 색<small>모든 차트의 기본 색 묶음. 차트 하나만 바꾸려면 셀의 ‘차트 바꾸기 → 색’ (늘어남·줄어듦의 초록·빨강은 그대로)</small></span>
        <span className="segmented" role="radiogroup" aria-label="차트 색">{PALETTES.map(([key,name])=>
          <button type="button" key={key} role="radio" aria-checked={(settings?.chartPalette ?? 'default') === key} disabled={!settings} onClick={()=>save({chartPalette:key})}>
            <span className="palette-pick" aria-hidden="true">{PALETTE_PREVIEW[key].map(c=><i key={c} style={{background:c}}/>)}</span>{name}</button>)}</span></div>
      <p className="setting-note">모델·추론 강도·권한은 오른쪽 대화 칸 아래에서 에이전트별로 고릅니다(분석도 같은 값을 씁니다).</p>

      <h3>연결 상태</h3>
      <ul className="setting-list">
        {Object.entries(AGENTS).map(([id,label])=><li key={id}><b>{label}</b><span>{state(agents?.[id])}</span></li>)}
        <li><b>Timestral(시계열 예측)</b><span>{engines ? (engines.timestral ? '이 Mac에 준비됨' : '없음') : '확인 중'}</span></li>
        <li><b>분석 Python(pandas)</b><span>{engines ? (engines.analysisPython ? '준비됨' : '기본 환경 사용') : '확인 중'}</span></li>
      </ul>
      <p className="setting-note">에이전트는 이 Mac에 로그인된 CLI를 그대로 씁니다. 로그인은 대화 칸에서 해당 에이전트를 고르면 안내됩니다.</p>

      <h3>데이터와 저장 공간</h3>
      {info ? <>
        <ul className="setting-list">
          <li><b>분석 데이터 위치</b><span><code>{info.dataDir}</code> · {size(info.dataBytes)}</span></li>
          <li><b>위키 폴더</b><span><code>{info.wikiDir}</code>{info.wikiInVault &&
            (info.wikiVault ? ` · omw 볼트 ‘${info.wikiVault}’ (저장하면 자동 색인)` : ' · omw 볼트 이름 미설정')}</span></li>
          {info.wikiIndex && <li><b>마지막 자동 색인</b><span>{new Date(info.wikiIndex.at).toLocaleString('ko-KR')} · {info.wikiIndex.ok ? '완료'
            : <b className="index-failed">실패 — {info.wikiIndex.reason || '원인 불명'}{info.wikiVault && <> (터미널에서 <code>omw reindex --vault "{info.wikiVault}"</code>)</>}</b>}</span></li>}
          {info.wikiIndexPending && <li role="status"><b>자동 색인</b><span>처리 중…</span></li>}
          <li><b>CSV 한도</b><span>최대 {size(info.limits.largeBytes)} · {info.limits.largeColumns.toLocaleString('ko-KR')}열 (빠른 계산·워크북 셀은 {size(info.limits.smallBytes)} · {info.limits.smallRows.toLocaleString('ko-KR')}행 · {info.limits.smallColumns}열 이하)</span></li>
        </ul>
        <div className="setting-row"><span>큰 CSV 속도 캐시<small>{info.cacheCount}개 · {size(info.cacheBytes)} — 지워도 다음 분석 때 다시 만들어집니다(첫 실행만 느려짐)</small></span>
          <button type="button" className="small" disabled={!info.cacheCount} onClick={()=>maintain('clear-cache', n=>`캐시 ${n}개를 비웠습니다.`)}>캐시 비우기</button></div>
        <div className="setting-row"><span>지운 셀 보관함<small>{info.trashCount}개 — 셀을 지우면 ‘되돌리기’를 위해 보관됩니다. 비우면 되돌릴 수 없습니다.</small></span>
          {confirmTrash ? <span><button type="button" className="small danger" onClick={()=>maintain('empty-trash', n=>`지운 셀 ${n}개를 완전히 삭제했습니다.`)}>완전히 삭제</button>{' '}
            <button type="button" className="small" onClick={()=>setConfirmTrash(false)}>취소</button></span>
            : <button type="button" className="small" disabled={!info.trashCount} onClick={()=>setConfirmTrash(true)}>보관함 비우기…</button>}</div>
      </> : <p className="setting-note">불러오는 중…</p>}
      {info?.vaults?.length > 0 && <>
        <h3>참고 볼트 (읽기 전용)</h3>
        <p className="setting-note">켠 볼트의 노트 중 질문과 관련된 것을 에이전트에게 함께 보냅니다(정의·방법론 참고용). MadBI는 이 볼트에 쓰지 않습니다. 켜면 해당 노트 내용이 선택한 에이전트(Codex 등)에 전달됩니다.</p>
        <ul className="setting-list">{info.vaults.map(v=>{ const on = (settings?.wikiReference ?? []).includes(v.name);
          return <li key={v.name}><b>{v.name}</b><span>노트 {v.notes}개{' '}
            <label className="setting-check"><input type="checkbox" checked={on} onChange={()=>save({wikiReference: on ? (settings.wikiReference ?? []).filter(n=>n !== v.name) : [...(settings?.wikiReference ?? []), v.name]})}/> 참고</label></span></li>; })}</ul>
      </>}
      {hidden?.length > 0 && <><div className="setting-row"><span>숨긴 분석<small>시작 화면 ‘최근 분석’에서 숨긴 {hidden.length}개</small></span></div>
        <ul className="setting-list">{hidden.map(item=><li key={item.id}><b>{item.name}</b><span>{item.rows.toLocaleString('ko-KR')}행 · 셀 {item.cells}개{' '}
          <button type="button" className="link" onClick={()=>unhide(item.id)}>다시 보이기</button></span></li>)}</ul></>}
      {note && <p role="status" className="setting-note"><b>{note}</b></p>}

      <h3>정보</h3>
      <ul className="setting-list">
        <li><b>MadBI 빌드</b><span><code>{info?.buildId || '—'}</code></span></li>
        <li><b>계산 위치</b><span>모든 계산은 이 Mac 안에서 실행 · 에이전트에게는 질문·표 정보·결과 일부만 전달</span></li>
      </ul>
    </section>
  </div>;
}
