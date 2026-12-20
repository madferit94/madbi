'use client';

import {formatNumber, formatSpec, formatCell} from '../lib/number-format.mjs';
import {formatsOf, useNumberPrefs} from './useNumberPrefs';
import Icon from './Icon';
import {Fragment, useEffect, useId, useRef, useState} from 'react';
import ContextMeter, {contextLevel} from './ContextMeter';
import {Markdown} from './Markdown';
import {ResultChart} from './AnalysisChart';
import {buildEvidence, reminderPrompt, sameEvidence, groupLabel, EVIDENCE_ROWS} from '../lib/compare-evidence.mjs';

// Right-panel chat with the official CLIs signed in on this Mac (through the
// app's local bridge). Conversations and per-agent settings are kept on this
// Mac by the analysis server; follow-ups resume the CLI's own session.
const E5 = ['low','medium','high','xhigh','max'];
const CODEX_MODELS = [
  ['gpt-6.2-astra','GPT-6.2 Astra',[...E5,'ultra'],'medium'], ['gpt-6.2-sol','GPT-6.2 Sol',[...E5,'ultra'],'medium'],
  ['gpt-6.1-sol','GPT-6.1 Sol',[...E5,'ultra'],'medium'], ['gpt-6.1-terra','GPT-6.1 Terra',[...E5,'ultra'],'medium'],
  ['gpt-6-astra','GPT-6 Astra',[...E5,'ultra'],'medium'], ['gpt-6-sol','GPT-6 Sol',[...E5,'ultra'],'medium'],
  ['gpt-6-luna','GPT-6 Luna',E5,'medium'], ['gpt-5.6-sol','GPT-5.6 Sol',[...E5,'ultra'],'medium'],
  ['gpt-5.6-terra','GPT-5.6 Terra',[...E5,'ultra'],'medium'], ['gpt-5.6-luna','GPT-5.6 Luna',E5,'medium']];
const CLAUDE_MODELS = [
  ['claude-opus-5-5','Opus 5.5',E5,'medium',true], ['claude-fable-5-2','Fable 5.2',E5,'medium',true],
  ['claude-sonnet-5-5','Sonnet 5.5',E5,'medium'], ['claude-haiku-5-5','Haiku 5.5',E5,'medium'],
  ['claude-opus-5','Opus 5',E5,'high',true], ['claude-fable-5-1','Fable 5.1',E5,'high'], ['claude-fable-5','Fable 5',E5,'high'],
  ['claude-opus-4-8','Opus 4.8',E5,'high'], ['claude-sonnet-5','Sonnet 5',E5,'high'], ['claude-opus-4-7','Opus 4.7',E5,'high'],
  ['claude-opus-4-6','Opus 4.6',['low','medium','high','max'],'high'], ['claude-sonnet-4-6','Sonnet 4.6',['low','medium','high','max'],'high'],
  ['claude-haiku-4-5','Haiku 4.5',[],'']];
const AGENTS = {
  codex: {name:'Codex', boost:'빠른 처리 · 사용량이 더 많이 차감됩니다', models:CODEX_MODELS,
    modes:[['chat','읽기 전용','safe','파일을 바꾸거나 명령을 실행하지 않습니다'],
      ['workspace','기본 권한','moderate','작업 폴더 안에서 파일 수정·명령 실행'],
      ['full','전체 접근','danger','묻지 않고 파일·명령·네트워크 전부 허용']]},
  claude: {name:'Claude Code', boost:'Fast 모드 · 구독 한도가 아니라 사용 크레딧에서 별도 청구됩니다', models:CLAUDE_MODELS,
    modes:[['chat','대화만','safe','도구 없이 답만 합니다'], ['plan','계획','planning','읽기만 하고 실행·수정은 하지 않습니다'],
      ['default','항상 확인','safe','승인이 필요한 도구는 이 창에서 막힙니다'], ['acceptEdits','편집 허용','moderate','파일 편집을 자동 승인'],
      ['auto','자동','moderate','분류기가 권한 요청을 자동 검토'], ['bypassPermissions','전체 허용','danger','모든 권한 요청을 건너뜁니다']]},
  antigravity: {name:'Antigravity', models:null,
    modes:[['plan','계획','planning','읽기만 하고 실행·수정은 하지 않습니다'], ['accept-edits','편집 허용','moderate','파일 편집을 자동 승인'],
      ['auto','자동','moderate','권한 요청을 자동 처리']]},
};
const ORDER = ['codex','claude','antigravity'];
// The analysis request box offers the same models and reasoning levels.
export const modelsFor = (agent, antigravityNames) => agent === 'antigravity' ? antigravityModels(antigravityNames ?? []) : AGENTS[agent]?.models ?? [];
export { EFFORT_LABEL };
const EFFORT_LABEL = {low:'낮음', medium:'보통', high:'높음', xhigh:'매우 높음', max:'최대', ultra:'울트라'};
const AGY_EFFORT = {Low:'low', Medium:'medium', High:'high', XHigh:'xhigh', Max:'max'};
const TIER = {safe:'var(--ok)', planning:'#4f8ef7', moderate:'var(--warn)', danger:'var(--danger)'};

// "Gemini 4 Neon (High)" → model "Gemini 4 Neon" with effort high. Names whose
// suffix is not a reasoning level ("Orchestrator (Neon)") stay whole.
function antigravityModels(names) {
  const families = new Map();
  for (const name of names) {
    const match = /^(.*) \((Low|Medium|High|XHigh|Max)\)$/.exec(name);
    const family = match ? match[1] : name;
    if (!families.has(family)) families.set(family, {efforts:[], names:{}});
    const item = families.get(family);
    if (match) { item.efforts.push(AGY_EFFORT[match[2]]); item.names[AGY_EFFORT[match[2]]] = name; }
    else item.names[''] = name;
  }
  return [...families].map(([family,{efforts,names}])=>{
    const ordered = E5.filter(e=>efforts.includes(e));
    return [family, family, ordered, ordered.includes('medium') ? 'medium' : ordered[0] ?? '', false, names];
  });
}

export function AgentMark({id, size = 22}) {
  if (id === 'claude') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#d97757"/>
    <g stroke="#fff" strokeWidth="2" strokeLinecap="round">{[0,30,60,90,120,150].map(a=>
      <line key={a} x1="12" y1="5.5" x2="12" y2="18.5" transform={`rotate(${a} 12 12)`}/>)}</g></svg>;
  if (id === 'antigravity') return <AntigravityMark size={size}/>;
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#5b5bd6"/>
    <path d="M8.5 9.5 11 12l-2.5 2.5M12.5 15h3" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
function AntigravityMark({size}) {
  const gradient = 'agy-' + useId().replace(/:/g,'');
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <defs><linearGradient id={gradient} x1="3" y1="0" x2="21" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#3f7bf6"/><stop offset=".38" stopColor="#34a853"/>
      <stop offset=".68" stopColor="#fbbc04"/><stop offset="1" stopColor="#ea4335"/></linearGradient></defs>
    <path d="M4.5 20.5C7 15 9 5.5 12 5.5S17 15 19.5 20.5" fill="none" stroke={`url(#${gradient})`}
      strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
function BrainIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.5 3.5a3 3 0 0 0-3 3 3 3 0 0 0-2.5 4.6A3.5 3.5 0 0 0 5.5 17a3 3 0 0 0 4 3V3.5z"/>
    <path d="M14.5 3.5a3 3 0 0 1 3 3 3 3 0 0 1 2.5 4.6 3.5 3.5 0 0 1-1.5 5.9 3 3 0 0 1-4 3V3.5z"/></svg>;
}
function ShieldIcon({tier}) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={TIER[tier] ?? 'currentColor'} strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/>{tier === 'danger' && <path d="M4 4l16 16"/>}</svg>;
}
function ZapIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>;
}
function ListIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>;
}
function PlusIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>;
}

function Rich({text}) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part,i)=>part.startsWith('**') && part.endsWith('**') && part.length > 4
    ? <strong key={i}>{part.slice(2,-2)}</strong> : <Fragment key={i}>{part}</Fragment>);
}
function attachmentText(result) {
  if (!result) return '';
  const rows = Array.isArray(result.rows) ? result.rows.slice(0, 200) : [];
  return JSON.stringify({질문:result.question, 계산:result.label, 원본:result.sourceId, 실행:result.executionId,
    조건:result.filter ?? null, 열:result.columns, 행:rows,
    ...(result.rows?.length > rows.length ? {생략:`앞 ${rows.length}행만 첨부`} : {}),
    ...(result.truncated ? {범위:'처음 100개 그룹'} : {})});
}
function when(ms) {
  const diff = Date.now() - ms;
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return Math.floor(diff/60_000) + '분 전';
  if (diff < 86_400_000) return Math.floor(diff/3_600_000) + '시간 전';
  return new Date(ms).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'});
}
// Width that fits the chosen label (the native control would size to the longest option).
const fit = label => {
  let em = 0;
  for (const ch of String(label ?? '')) em += /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? .64 : .54;
  return {width:`calc(${em.toFixed(2)}em + 18px)`};
};
const blank = agent => ({id:crypto.randomUUID(), agent, title:'', session:null, sessions:{}, seen:{}, contexts:{}, turns:[], updatedAt:Date.now()});
// One conversation can move between agents. Each agent keeps its own CLI session
// (sessions[agent]); seen[agent] is how many turns of this conversation that
// session already knows. Conversations saved before this had a single agent.
function normalize(c) {
  const turns = c.turns.map(t=>t.agent ? t : {...t, agent:c.agent});
  return {...c, turns, sessions:c.sessions ?? (c.session ? {[c.agent]:c.session} : {}), seen:c.seen ?? {[c.agent]:turns.length},
    contexts:c.contexts ?? (c.context ? {[c.agent]:c.context} : {})};
}
const HANDOFF_TURNS = 12, HANDOFF_TEXT = 4000, HANDOFF_TOTAL = 24000;
// What the agent about to answer has not seen: the turns other agents handled since its last turn.
function handoffText(conversation, agent, names) {
  const from = conversation.seen?.[agent] ?? 0;
  const told = t => t.text || (t.analysis?.cells.length ? `(MadBI가 분석 셀 ${t.analysis.cells.length}개를 실행해 노트북에 저장함${t.analysis.plan ? ': ' + t.analysis.plan.map((q,i)=>q + ({skipped:' [건너뜀]', failed:' [실행 실패]'}[t.analysis.marks?.[i]] ?? '')).join(' / ') : ''}${t.analysis.skipped.length && !t.analysis.marks ? ` (이 중 ${t.analysis.skipped.length}개는 건너뜀)` : ''}. 수치는 노트북 셀 요약을 볼 것)` : '');
  const missed = conversation.turns.slice(from).filter(t=>told(t) && t.state !== 'streaming').map(t=>t.text ? t : {...t, text:told(t)});
  if (!missed.length) return {text:'', count:0};
  let kept = missed.slice(-HANDOFF_TURNS);
  const line = t => (t.role === 'user' ? `사용자 → ${names[t.agent] ?? t.agent}: ` : `${names[t.agent] ?? t.agent}: `) + (t.text.length > HANDOFF_TEXT ? t.text.slice(0, HANDOFF_TEXT) + ' …(이하 생략)' : t.text);
  while (kept.length > 2 && kept.map(line).join('\n').length > HANDOFF_TOTAL) kept = kept.slice(2);
  const skipped = missed.length - kept.length;
  return {count:missed.length, text:[
    '[이 대화에서 다른 에이전트와 나눈 부분 — 참고용]',
    '아래는 같은 대화창에서 사용자가 다른 에이전트와 주고받은 내용이다. 네가 한 답이 아니다. 내용이 맞는지는 네가 판단하고, 이어지는 질문에 답할 때 맥락으로만 쓴다.',
    ...(skipped > 0 ? [`(앞의 ${skipped}개 문답은 길어서 생략함)`] : []),
    ...kept.map(line), '[여기까지]'].join('\n')};
}
const json = (url, init) => fetch(url,{cache:'no-store',...init}).then(r=>r.ok ? r.json() : null).catch(()=>null);

// ```sql / ```python blocks in an answer can be moved to the notebook's code editor.
function codeBlocks(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/```(sql|duckdb|python|py)[^\n]*\n([\s\S]*?)```/gi)) {
    const code = m[2].trim();
    if (code && code.length <= 20000) out.push({ language: /^(sql|duckdb)$/i.test(m[1]) ? 'sql' : 'python', code });
    if (out.length >= 3) break;
  }
  return out;
}

// CLI status lines are English ("Logged in using ChatGPT"); show them in Korean.
const koDetail = text => { const m = /^Logged in using (.+)$/i.exec(String(text || '').trim());
  return m ? m[1].replace(/an? /i,'') + ' 계정 로그인됨' : text; };

// A notebook cell this conversation made, shown inside the answer: chart, first rows, code.
// It is read from the notebook, so later edits to the cell show here too.
const CELL_ROWS = 6;
const cellValue = (v, column) => v === null || v === undefined ? '—' : typeof v === 'number' ? formatCell(v, column) : String(v);
function CellCard({run, number, revised, proposed, showAnswer, onReveal}) {
  if (!run) return <div className="chat-cell is-missing"><small>이 셀은 지금 노트북에 없습니다(지웠거나 다른 분석의 셀).</small></div>;
  const failed = run.outputs?.find(o=>o.ok === false);
  const rows = run.result?.rows ?? [], total = run.result?.total ?? rows.length;
  const charted = Boolean(run.result && run.chart && run.chart.type !== 'none' && rows.length > 1);
  const formats = formatsOf(run.tableView);
  const written = (v, j) => typeof v === 'number' && formats?.[run.result.columns[j]] ? formatSpec(v, formats[run.result.columns[j]]) : cellValue(v, run.result.columns[j]);
  return <div className="chat-cell">
    <div className="chat-cell-head"><b>셀 {String(number).padStart(2,'0')}</b><span title={run.title}>{run.title}</span>{revised && <em>고침</em>}{proposed && <em>수정 제안</em>}
      <button type="button" className="link small-link" title="가운데 노트북에서 이 셀로 이동합니다"
        onClick={()=>onReveal(run.id)}>노트북에서 보기</button></div>
    {run.specialistResult?.kind === 'custom' && <ul className="chat-cell-stats">{run.specialistResult.stats.slice(0, run.specialistResult.simple?.lead ?? 4).map((s,i)=><li key={i}><small>{s.label}</small><b>{s.value}</b></li>)}</ul>}
    {charted && <div data-chart-box><ResultChart result={run.result} chart={run.chart} formats={formats}/></div>}
    {/* With a chart the table is one click away: the card stays short and the chart leads. */}
    {run.result && (charted
      ? <details className="chat-cell-rows"><summary>표 보기 · {total.toLocaleString('ko-KR')}행</summary><div className="chat-cell-table"><table><thead><tr>{run.result.columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0, CELL_ROWS).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j} className={typeof v === 'number' ? 'is-number' : undefined}>{written(v, j)}</td>)}</tr>)}</tbody></table>
      {total > CELL_ROWS && <small>전체 {total.toLocaleString('ko-KR')}행 중 앞 {CELL_ROWS}행</small>}</div></details>
      : <div className="chat-cell-table"><table><thead><tr>{run.result.columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0, CELL_ROWS).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j} className={typeof v === 'number' ? 'is-number' : undefined}>{written(v, j)}</td>)}</tr>)}</tbody></table>
      {total > CELL_ROWS && <small>전체 {total.toLocaleString('ko-KR')}행 중 앞 {CELL_ROWS}행</small>}</div>)}
    {failed && <small role="alert">실행 오류: {String(failed.error ?? '').slice(0, 300)}</small>}
    {run.steps?.length > 0 && <details className="chat-cell-code"><summary>코드 보기 · {run.steps.length}단계</summary>
      {run.steps.map((step,i)=><div key={i}><small>{i+1}. {step.language === 'sql' ? 'SQL' : 'Python'}{step.purpose ? ' · ' + step.purpose : ''}</small><pre>{step.code}</pre></div>)}</details>}
    {proposed && <p className="chat-cell-hold" role="status">{proposed === 'failed' ? '고친 코드가 실행되지 않아 셀을 바꾸지 않았습니다.' : '이 대화에서 만든 셀이 아니어서 바로 바꾸지 않았습니다.'}
      {run.pending ? ' 위는 지금 셀 그대로입니다. 노트북의 이 셀에서 제안을 확인하고 ‘적용’ 또는 ‘취소’를 누르세요.' : ' 제안은 이미 처리되었습니다.'}</p>}
    {showAnswer && run.answer && run.answerStale && <small className="chat-cell-stale">아래 해석은 셀을 고치거나 다시 계산하기 전 결과 기준입니다.</small>}
    {showAnswer && run.answer && <Markdown text={run.answer}/>}
    {run.specialist && !run.specialistResult && <small>이 셀에는 전문 에이전트 실행 제안이 있습니다. 노트북의 셀에서 확인하고 승인하면 실행됩니다.</small>}
  </div>;
}

export default function AgentChat({onClose, closeLabel = '대화 접기'}) {
  const [conversation,setConversation] = useState(()=>blank('codex'));
  const [list,setList] = useState([]);
  const [view,setView] = useState('chat');
  const [prefs,setPrefs] = useState({});
  const [status,setStatus] = useState(null);
  const [statusError,setStatusError] = useState('');
  const [agyNames,setAgyNames] = useState(null);
  const [picker,setPicker] = useState(false);
  const [draft,setDraft] = useState('');
  const [busy,setBusy] = useState(false);
  // Requests typed while one is running wait here and are sent one by one, in order.
  const [queue,setQueue] = useState([]);
  // Specialist mode: while one is switched on, each request runs that specialist (inputs are filled from the words and shown before running).
  const [specialists,setSpecialists] = useState([]);
  const [expert,setExpert] = useState(null);
  useEffect(()=>{ fetch('/api/specialists',{cache:'no-store'}).then(r=>r.ok ? r.json() : null).then(b=>setSpecialists(b?.custom ?? [])).catch(()=>{}); },[]);
  const expertSpec = specialists.find(s=>s.id === expert) ?? null;
  // Pipeline mode: while on, a request is split into steps that each read the result of the step before.
  const [pipe,setPipe] = useState(false);
  // Which table new analyses read when the notebook has a cleaned one: 'clean' (default), 'raw', or 'auto' (the agent decides).
  const [readFrom,setReadFrom] = useState('clean');
  const [current,setCurrent] = useState(null);
  const [attach,setAttach] = useState(true);
  const [useWiki,setUseWiki] = useState(true);
  const [useSchema,setUseSchema] = useState(true);
  useNumberPrefs();
  const [useCells,setUseCells] = useState(false);
  // On an analysis page a question becomes an analysis (code, table, chart) unless this is off.
  const [analyzeOn,setAnalyzeOn] = useState(true);
  // Notebook cells by analysis, for the cards inside answers. The open analysis sends its own list.
  const [notebooks,setNotebooks] = useState({});
  useEffect(()=>{ const take = e => { const d = e.detail; if (d?.analysisId && Array.isArray(d.runs)) setNotebooks(n=>({...n, [d.analysisId]:d.runs})); };
    window.addEventListener('madbi:runs', take); return ()=>window.removeEventListener('madbi:runs', take); },[]);
  // On an analysis page the chat can tell the agent what the table looks like.
  const [analysisId,setAnalysisId] = useState(null);
  // Another analysis: specialist mode does not follow the user there.
  useEffect(()=>{ setExpert(null); setPipe(false); setReadFrom('clean'); },[analysisId]);
  // The newest cleaning cell of the open notebook (same rule as the server: by when it was made).
  const cleanCell = (list=>{ let at = -1; const made = r=>r.clean.madeAt ?? r.createdAt ?? 0;
    list.forEach((r,i)=>{ if (r.clean && r.result && !r.error && !r.clean.tooLarge && (at < 0 || made(r) >= made(list[at]))) at = i; });
    return at < 0 ? null : {id:list[at].id, number:at + 1}; })(notebooks[analysisId] ?? []);
  useEffect(()=>{ setAnalysisId(/^\/analysis\/([a-f0-9-]{36})/.exec(window.location.pathname)?.[1] ?? null); },[]);
  const [carrying,setCarrying] = useState(false);
  // The compared metric group questions are about (‘지난 회차와 비교’). It stays for follow-ups
  // until another group is chosen there or the box is unticked.
  const [target,setTarget] = useState(null);
  const [sendError,setSendError] = useState('');
  const input = useRef(null);
  useEffect(()=>{
    const take = e => { const d = e.detail; if (!d?.target) return;
      setTarget(previous=>d.link || previous ? d.target : previous);
      if (d.link) { setView('chat'); setTimeout(()=>input.current?.focus(), 0); } };
    window.addEventListener('madbi:compare-target', take); return ()=>window.removeEventListener('madbi:compare-target', take);
  },[]);
  // A suggested request from the notebook: placed in the box, sent when the user sends it.
  useEffect(()=>{ const fill = e => { const text = e.detail?.text; if (typeof text !== 'string') return;
      setDraft(text.slice(0, 8000)); setView('chat'); setTimeout(()=>input.current?.focus(), 0); };
    window.addEventListener('madbi:chat-draft', fill); return ()=>window.removeEventListener('madbi:chat-draft', fill); },[]);
  function openEvidence(ref) {
    const here = /^\/analysis\/([a-f0-9-]{36})/.exec(window.location.pathname)?.[1];
    if (here === ref.analysisId && document.querySelector('.ai-analysis'))
      return window.dispatchEvent(new CustomEvent('madbi:compare-open',{detail:ref}));
    // Another analysis is open: go to that round's comparison and reopen this conversation there.
    const q = new URLSearchParams({view:'compare', metricId:ref.metricId, group:JSON.stringify(ref.group ?? {}), label:ref.label, kind:ref.kind,
      n:String(ref.rowTotal), chat:latest.current.id});
    window.location.href = '/analysis/' + ref.analysisId + '?' + q;
  }
  const active = useRef(null);
  const log = useRef(null);
  const latest = useRef(conversation);
  latest.current = conversation;

  const agent = conversation.agent;
  const info = AGENTS[agent];
  const models = agent === 'antigravity' ? antigravityModels(agyNames ?? []) : info.models;
  const saved = prefs[agent] ?? {};
  const model = models.find(m=>m[0] === saved.model) ?? models[0];
  const efforts = model?.[2] ?? [];
  const setting = {model:model?.[0] ?? '', effort:efforts.includes(saved.effort) ? saved.effort : model?.[3] ?? '',
    mode:info.modes.some(m=>m[0] === saved.mode) ? saved.mode : info.modes[0][0],
    boost:Boolean(saved.boost && info.boost && (agent !== 'claude' || model?.[4]))};
  const mode = info.modes.find(m=>m[0] === setting.mode);
  const state = status?.[agent];

  async function refreshList() { const items = await json('/api/agents/conversations'); if (items) setList(items); }
  async function refresh() {
    setStatusError('');
    try {
      const response = await fetch('/api/agents/status',{cache:'no-store'});
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      setStatus(body);
    } catch (failure) { setStatus(null); setStatusError(failure.message || '에이전트 상태를 확인하지 못했습니다.'); }
  }
  useEffect(()=>{
    (async()=>{
      const stored = await json('/api/agents/prefs');
      if (stored) { setPrefs(stored); if (AGENTS[stored.agent]) setConversation(c=>c.turns.length ? c : {...c, agent:stored.agent}); }
    })();
    refresh(); refreshList();
    const resume = new URLSearchParams(window.location.search).get('chat');
    if (resume && /^[a-f0-9-]{36}$/.test(resume)) json('/api/agents/conversations/'+resume).then(found=>{
      if (!found) return;
      setConversation(c=>c.turns.length ? c : normalize(found));
      const last = found.turns.findLast(t=>t.compare)?.compare;
      if (last) setTarget(t=>t ?? {analysisId:last.analysisId, metricId:last.metricId, label:last.label, kind:last.kind, group:last.group}); });
    const take = event => { setCurrent(event.detail ?? null); setAttach(true); };
    window.addEventListener('madbi:current-result', take);
    return ()=>{ window.removeEventListener('madbi:current-result', take); active.current?.abort(); };
  },[]);
  // Load Antigravity's models up front so they are ready when it is chosen.
  useEffect(()=>{ json('/api/agents/models').then(body=>setAgyNames(body?.models ?? [])); },[]);
  useEffect(()=>{ log.current?.scrollTo({top:log.current.scrollHeight}); },[conversation.turns, view]);

  // The analysis request box changes the same settings: keep both in step.
  useEffect(()=>{ const take = e => { if (e.detail && e.detail.from !== 'chat') setPrefs(e.detail.prefs); };
    window.addEventListener('madbi:prefs', take); return ()=>window.removeEventListener('madbi:prefs', take); },[]);
  function storePrefs(next) {
    setPrefs(next);
    window.dispatchEvent(new CustomEvent('madbi:prefs',{detail:{from:'chat', prefs:next}}));
    fetch('/api/agents/prefs',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)}).catch(()=>{});
  }
  const change = patch => storePrefs({...prefs, agent, [agent]:{...setting, ...patch}});
  function persist(record) {
    if (!record.turns.length) return;
    const clean = {...record, turns:record.turns.map(t=>t.state === 'streaming' ? {...t, state:'stopped'} : t)};
    fetch('/api/agents/conversations/'+record.id,{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(clean)}).then(refreshList).catch(()=>{});
  }
  function chooseAgent(id) {
    setPicker(false);
    if (id === agent) return;
    storePrefs({...prefs, agent:id});
    // The conversation stays; the chosen agent continues it (its own session, plus what it missed).
    edit(c=>({...c, agent:id, session:c.sessions?.[id] ?? null, context:c.contexts?.[id] ?? null}));
    setView('chat');
  }
  async function open(id) {
    if (busy) return;
    const found = await json('/api/agents/conversations/'+id);
    if (found) { setConversation(normalize(found)); setView('chat');
      // Follow-ups in a reopened conversation stay with the metric group of its last question.
      const last = found.turns.findLast(t=>t.compare)?.compare;
      if (last) setTarget({analysisId:last.analysisId, metricId:last.metricId, label:last.label, kind:last.kind, group:last.group}); }
  }
  async function remove(id) {
    await fetch('/api/agents/conversations/'+id,{method:'DELETE'}).catch(()=>{});
    if (conversation.id === id) setConversation(blank(agent));
    refreshList();
  }
  async function login(id) {
    await fetch('/api/agents/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({agent:id})})
      .catch(()=>null);
    setStatusError(id === 'antigravity' ? '열린 터미널에서 로그인을 마친 뒤 다시 질문해 주세요.'
      : '브라우저에서 로그인을 마친 뒤 다시 질문해 주세요.');
  }

  useEffect(()=>{ if (busy || !queue.length) return;
    const [next, ...rest] = queue; setQueue(rest); send(null, next); },[busy, queue]);   // eslint-disable-line react-hooks/exhaustive-deps
  function edit(change) {
    // Applied to the ref at once: the save right after a turn must include this change, not wait for the next render.
    const next = change(latest.current); latest.current = next; setConversation(next);
  }
  function send(event, waiting) {
    event?.preventDefault();
    const question = (waiting ?? draft).trim();
    if (!question || (agent === 'antigravity' && agyNames === null)) return;
    if (busy) { if (waiting === undefined) { setQueue(q=>q.length < 20 ? [...q, question] : q); setDraft(''); } return; }
    // A question about a compared metric group is answered from that evidence, in words.
    // So is a question sent with a cell's result attached (‘대화에 첨부’).
    return analyzing && !target && !(attach && current) ? analyzeTurn(question) : chat(question);
  }
  // Question → analysis. The server decides the size of the request (one cell, a plan of several,
  // a change to a cell made here) and runs it; a question that needs no calculation falls back to chat().
  async function analyzeTurn(question, forced) {
    const controller = new AbortController();
    controller.job = analysisId;
    active.current = controller;
    setBusy(true); setSendError(''); setDraft(d=>d.trim() === question ? '' : d); setView('chat');
    // The last answer asked for a missing specialist setting: this message is the answer, so the settings decided so far go along.
    const lastAgent = [...latest.current.turns].reverse().find(t=>t.role === 'agent');
    const la = lastAgent?.analysis?.analysisId === analysisId && lastAgent.analysis.specialist && !lastAgent.analysis.ran ? lastAgent.analysis : null;
    const pending = forced ?? (la?.missing?.length ? {id:la.specialist, cell:la.cell ?? null, inputs:la.inputs ?? {}, ask:la.ask ?? ''}
      : la?.inputs ? {id:la.specialist, cell:la.cell ?? null, inputs:la.inputs, ask:'', ready:true} : null);
    const madeIds = latest.current.turns.flatMap(t=>t.analysis?.analysisId === analysisId ? t.analysis.cells.filter(c=>!c.proposed).map(c=>c.id) : []);
    const before = latest.current.turns.length;
    edit(c=>({...c, title:c.title || question.slice(0,60), updatedAt:Date.now(),
      turns:[...c.turns, {role:'user', agent, text:question},
        {role:'agent', agent, text:'', state:'streaming', model:model?.[1] ?? '기본 모델', status:'요청을 보내는 중…', analysis:{analysisId, kind:null, cells:[], plan:null, skipped:[]}}]}));
    const patchLast = change => edit(c=>({...c, turns:[...c.turns.slice(0,-1), change(c.turns.at(-1))]}));
    const patchAnalysis = change => patchLast(t=>({...t, analysis:change(t.analysis)}));
    let fallback = false, finished = false;
    try {
      const level = {low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max'}[setting.effort];
      const settings = await json('/api/settings');
      const response = await fetch(`/api/analyses/${analysisId}/converse`,{method:'POST',headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({question, agent, madeIds, ...(expertSpec ? {specialist:expertSpec.id} : {}), ...(pipe && analyzing && !target && !expertSpec && !pending ? {pipeline:true} : {}), ...(cleanCell && readFrom !== 'auto' ? {source:readFrom} : {}), ...(pending ? {pending} : {}), count:settings?.settings?.exploreCount ?? 4, share:{sample:useSchema, wiki:useWiki},
          model:agent === 'antigravity' ? (setting.model ? (level ? `${setting.model} (${level})` : setting.model) : undefined) : setting.model || undefined,
          effort:agent === 'antigravity' ? undefined : setting.effort || undefined})});
      if (!response.ok || !response.body) throw Error((await response.json().catch(()=>null))?.error || '보내지 못했습니다.');
      window.dispatchEvent(new CustomEvent('madbi:follow-job'));   // the notebook shows the same progress
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value,{stream:true});
        let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0,at); buffer = buffer.slice(at+1);
          let item; try { item = JSON.parse(line); } catch { continue; }
          if (item.type === 'status') patchLast(t=>({...t, status:item.text}));
          if (item.type === 'route') { if (item.kind === 'answer') fallback = true;
            // A custom specialist fits: the agent proposes it, the user checks the inputs and runs it.
            else if (item.kind === 'specialist-stop') patchLast(t=>({...t, text:`**${String(item.name ?? '').split(' · ')[0]}** 설정을 그만뒀어요. 다른 요청을 말씀해 주세요.`, analysis:undefined}));
            else if (item.kind === 'specialist' && item.mode) { const name = String(item.name ?? '').split(' · ')[0];
              const from = item.cellNumber ? `셀 ${String(item.cellNumber).padStart(2,'0')}의 결과` : '원본 전체';
              const shown = Array.isArray(item.shown) ? item.shown : [];
              const lines = shown.map(s=>`- ${s.label}: ${s.value}${s.byDefault ? ' (기본값)' : ''}`).join('\n');
              patchLast(t=>({...t, text:item.missing?.length
                  ? `**${name}**로 할게요. ${item.ask}` + (lines ? `\n\n지금까지 정한 것 (${from}):\n${lines}` : '')
                  : `**${name}** · ${from}로 이렇게 할게요.${item.note ? ' ' + item.note : ''}` + (lines ? `\n\n${lines}` : '') + `\n\n아래 **실행**을 누르면 계산하고, 결과는 노트북 셀로 저장됩니다. 바꿀 것이 있으면 말로 알려 주세요.`,
                analysis:{...t.analysis, kind:'specialist', specialist:item.id, specialistName:name, inputs:item.inputs, cell:item.cell, missing:item.missing ?? [], ask:item.ask ?? '', shown}})); }
            else if (item.kind === 'specialist') patchLast(t=>({...t, text:`전문 에이전트 **${item.name}**(으)로 볼 수 있는 질문입니다. ${item.summary}\n\n아래 버튼을 누르면 입력을 확인하는 창이 열립니다. 거기서 실행해야 계산이 시작되고, 결과는 노트북 셀로 저장됩니다.`, analysis:{...t.analysis, kind:'specialist', specialist:item.id, specialistName:String(item.name ?? '').split(' · ')[0]}}));
            else patchAnalysis(a=>({...a, kind:item.kind, ...(item.start ? {start:item.start} : {})})); }
          // A cell is revised by the agent that wrote it, with that agent's default model.
          if (item.type === 'run' && (item.revised || item.proposed) && AGENTS[item.run.agent] && item.run.agent !== agent) patchLast(t=>({...t, agent:item.run.agent, model:undefined}));
          if (item.type === 'questions') patchAnalysis(a=>({...a, plan:item.questions}));
          if (item.type === 'plan' && item.plan?.title) patchLast(t=>({...t, status:`‘${item.plan.title}’ 코드를 실행하는 중…`}));
          if (item.type === 'run') { setNotebooks(n=>({...n, [analysisId]:(n[analysisId] ?? []).some(r=>r.id === item.run.id)
              ? n[analysisId].map(r=>r.id === item.run.id ? item.run : r) : [...(n[analysisId] ?? []), item.run]}));
            patchLast(t=>({...t, text:t.analysis.plan ? t.text : item.run.answer ?? '',
              analysis:{...t.analysis, cells:[...t.analysis.cells.filter(c=>c.id !== item.run.id), {id:item.run.id, ...(item.revised ? {revised:true} : {}), ...(item.proposed ? {proposed:item.proposed} : {})}]}})); }
          if (item.type === 'skipped') patchAnalysis(a=>({...a, skipped:[...a.skipped, `${item.question} — ${item.message}`]}));
          if (Number.isInteger(item.step) && (item.type === 'run' || item.type === 'skipped')) patchAnalysis(a=>{ const marks = [...(a.marks ?? [])];
            marks[item.step] = item.type === 'skipped' ? 'skipped' : item.failed ? 'failed' : 'done'; return {...a, marks:Array.from(marks, m=>m ?? 'wait')}; });
          if (item.type === 'summary') patchLast(t=>({...t, text:item.text}));
          if (item.type === 'done') { finished = true; patchLast(t=>({...t, state:'done', status:undefined})); }
          if (item.type === 'error') { finished = true;
            patchLast(t=>({...t, status:undefined, state:item.cancelled ? 'stopped' : 'error', error:item.cancelled ? undefined : item.message})); }
        }
      }
      if (!finished) patchLast(t=>({...t, status:undefined, state:'error', error:'분석이 중간에 끊겼습니다.'}));
    } catch (failure) {
      patchLast(t=>({...t, status:undefined, state:controller.signal.aborted ? 'stopped' : 'error', error:controller.signal.aborted ? undefined : failure.message}));
    } finally {
      if (active.current === controller) active.current = null;
    }
    if (fallback && !controller.signal.aborted) {
      // No calculation needed: answer in words, as an ordinary chat turn.
      edit(c=>({...c, turns:c.turns.slice(0, before)}));
      return chat(question);
    }
    setBusy(false);
    window.dispatchEvent(new CustomEvent('madbi:job-done'));
    edit(c=>({...c, updatedAt:Date.now()}));
    persist(latest.current);
  }
  // A specialist picked on a cell (‘전문 에이전트 붙이기’): the conversation starts here, on that cell's result.
  const pickRef = useRef(null);
  pickRef.current = detail => { if (!analysisId || !detail?.id) return;
    if (busy) return setSendError('지금 하는 작업이 끝난 뒤에 전문 에이전트를 골라 주세요.');
    setSendError(''); setView('chat');
    const who = String(detail.name || '전문 에이전트').split(' · ')[0];
    analyzeTurn(detail.cell ? `셀 ${String(detail.number ?? '').padStart(2,'0')}의 결과로 ${who} 실행` : `${who}으로 예측하고 싶어요`, {id:detail.id, cell:detail.cell ?? null, inputs:{}, ask:'', ...(detail.cell ? {} : {fresh:true})}); };
  useEffect(()=>{ const take = e => pickRef.current?.(e.detail);
    window.addEventListener('madbi:specialist-chat', take); return ()=>window.removeEventListener('madbi:specialist-chat', take); },[]);
  // "이렇게 할게요" → 실행: the settings decided in the conversation go straight to the specialist (no form).
  async function runSpecialist(index) {
    const turn = latest.current.turns[index], a = turn?.analysis;
    if (!a?.specialist || a.missing?.length || a.ran || busy) return;
    const patchTurn = change => edit(c=>({...c, turns:c.turns.map((t,i)=>i === index ? change(t) : t)}));
    const controller = new AbortController();
    controller.job = a.analysisId;                  // ■ cancels this analysis's job on the server; a cancelled run saves nothing
    active.current = controller;
    setBusy(true); setSendError(''); patchTurn(t=>({...t, status:'계산하는 중…', state:'streaming', analysis:{...t.analysis, runError:undefined}}));
    try {
      const response = await fetch(`/api/analyses/${a.analysisId}/specialists`,{method:'POST',headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({id:a.specialist, inputs:a.inputs ?? {}, ...(a.cell ? {cell:a.cell} : {}), agent, model:agent === 'antigravity' ? undefined : setting.model || undefined, effort:agent === 'antigravity' ? undefined : setting.effort || undefined})});
      const made = await response.json().catch(()=>null);
      if (made?.cancelled) throw Object.assign(Error('중단했습니다. 저장된 셀은 없습니다.'), {stopped:true});
      if (!response.ok || !made?.id) throw Error(made?.error || '실행하지 못했습니다.');
      window.dispatchEvent(new CustomEvent('madbi:specialist-run',{detail:{run:made, own:true}}));
      setNotebooks(n=>({...n, [a.analysisId]:[...(n[a.analysisId] ?? []).filter(r=>r.id !== made.id), made]}));
      patchTurn(t=>({...t, status:undefined, state:'done', analysis:{...t.analysis, ran:true, cells:[...(t.analysis.cells ?? []).filter(c=>c.id !== made.id), {id:made.id}]}}));
    } catch (failure) {
      const stopped = controller.signal.aborted || failure.stopped;
      patchTurn(t=>({...t, status:undefined, state:'done', analysis:{...t.analysis, runError:stopped ? '중단했습니다. 저장된 셀은 없습니다.' : failure.message}}));
    } finally { if (active.current === controller) active.current = null; setBusy(false); persist(latest.current); }
  }
  // Run from the form opened with ‘직접 설정’: the result belongs to the proposal it was opened from.
  useEffect(()=>{ const take = e => { const d = e.detail; if (d?.own || typeof d?.proposal !== 'string' || !d.run?.id) return;
      const [conversationId, at] = d.proposal.split(':'), index = Number(at);
      if (latest.current.id !== conversationId || latest.current.turns[index]?.analysis?.specialist === undefined) return;
      setNotebooks(n=>({...n, [d.run.analysisId]:[...(n[d.run.analysisId] ?? []).filter(r=>r.id !== d.run.id), d.run]}));
      edit(c=>({...c, turns:c.turns.map((t,i)=>i === index ? {...t, analysis:{...t.analysis, ran:true, runError:undefined, cells:[...(t.analysis.cells ?? []).filter(x=>x.id !== d.run.id), {id:d.run.id}]}} : t)}));
      persist(latest.current); };
    window.addEventListener('madbi:specialist-run', take); return ()=>window.removeEventListener('madbi:specialist-run', take); },[]);   // eslint-disable-line react-hooks/exhaustive-deps
  function stop() {
    setQueue([]);   // stopping also drops what was waiting; nothing runs behind the user's back
    const controller = active.current;
    if (controller?.job) fetch(`/api/analyses/${controller.job}/ai-runs/active`,{method:'DELETE'}).catch(()=>{});
    controller?.abort();
  }
  async function chat(question) {
    setBusy(true);   // before the wiki lookup, so a second Enter cannot send twice
    setSendError('');
    // The comparison this question is about is fixed here, at send time. Choosing another
    // metric group while the answer is on its way does not change this turn's reference.
    const bound = target;
    let compare = null, evidenceText = '';
    if (bound) {
      const q = new URLSearchParams({view:'evidence', metricId:bound.metricId, group:JSON.stringify(bound.group ?? {}), limit:String(EVIDENCE_ROWS)});
      const evidence = await json(`/api/analyses/${bound.analysisId}/comparison?${q}`);
      if (!evidence?.metric) { setBusy(false); setSendError('비교 근거를 읽지 못해 질문을 보내지 않았습니다. 비교 화면을 확인하거나 ‘비교 근거’ 선택을 풀고 다시 보내 주세요.'); return; }
      const built = buildEvidence(evidence);
      compare = built.ref;
      const earlier = latest.current.turns.at(-1);
      evidenceText = latest.current.session && earlier?.role === 'agent' && earlier.state === 'done' && (earlier.agent ?? agent) === agent && sameEvidence(earlier.compare, compare)
        ? reminderPrompt(compare) : built.prompt;
    }
    const shared = attach && current ? attachmentText(current) : '';
    let prompt = shared ? question + '\n\n[첨부: MadBI에서 계산한 현재 결과]\n' + shared : question;
    if (evidenceText) prompt += '\n\n' + evidenceText;
    let wikiUsed = [];
    if (useSchema && analysisId) {
      const schema = await json(`/api/analyses/${analysisId}/schema`);
      if (schema?.columns) prompt += `\n\n[현재 분석의 원본 표: ${schema.name} · ${schema.rowCount}행]\n열: ${schema.columns.map(c=>`${c.name}(${c.type}${c.nulls ? `, 빈 값 ${c.nulls}행` : ''}${c.values ? `, 값: ${c.values.join('|')}` : ''})`).join(', ')}\n앞 5행: ${JSON.stringify(schema.sample.rows)}\n` +
        '(전체 값을 계산해야 하는 질문이면, 계산은 가운데 분석에서 하도록 ‘분석 셀로 실행’을 권하라.)' +
        '\n(코드를 줄 때는 MadBI 셀 규칙대로: SQL은 원본 표 이름 data(DuckDB, 앞 셀은 cell_01…), Python은 입력 df(pandas)를 쓰고 결과 표를 result 변수에 넣는다. 파일 읽기·네트워크는 막혀 있다.)';
    }
    if (useCells && analysisId) {
      const notebook = await json(`/api/analyses/${analysisId}/notebook`);
      if (notebook?.count) prompt += `\n\n[현재 분석 노트북: 셀 ${notebook.count}개 · ‘현재 파라미터’ 줄(있으면)을 빼고 각 줄이 셀 하나(번호·제목·질문·결과 앞 5행·해석·전문 에이전트 결과, 해석주의가 붙은 해석은 지금 결과와 다를 수 있음)]\n${notebook.text}\n` +
        '(셀을 말할 때는 “셀 02”처럼 번호로. 위에 없는 숫자는 지어내지 말 것.)';
    }
    if (useWiki) {
      const wiki = await json('/api/wiki/context?q=' + encodeURIComponent(question));
      if (wiki?.text) { prompt += '\n\n[참고: 사용자의 MadBI 위키]\n' + wiki.text; wikiUsed = wiki.used; }
    }
    // A conversation continued from a summarised one carries that summary into its first turn.
    if (!latest.current.session && latest.current.carry) prompt = '[이전 대화 요약]\n' + latest.current.carry + '\n\n' + prompt;
    // Turns other agents handled since this agent's last turn travel with the question.
    const handoff = handoffText(latest.current, agent, Object.fromEntries(ORDER.map(id=>[id, AGENTS[id].name])));
    if (handoff.text) prompt = handoff.text + '\n\n' + prompt;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setDraft(d=>d.trim() === question ? '' : d); setView('chat');
    const modelLabel = model?.[1] ?? '기본 모델';
    const cliModel = agent === 'antigravity' ? (model?.[5]?.[setting.effort] ?? model?.[5]?.[''] ?? undefined) : setting.model || undefined;
    edit(c=>({...c, title:c.title || question.slice(0,60), updatedAt:Date.now(),
      turns:[...c.turns, {role:'user', agent, text:question, attached:Boolean(shared), wiki:wikiUsed.map(w=>w.title), ...(handoff.count ? {handoff:handoff.count} : {}), ...(compare ? {compare:{...compare, keys:[]}} : {})},
        {role:'agent', agent, text:'', state:'streaming', model:modelLabel, ...(compare ? {compare} : {})}]}));
    const patchLast = change => edit(c=>({...c, turns:[...c.turns.slice(0,-1), change(c.turns.at(-1))]}));
    try {
      const response = await fetch('/api/agents/turn',{method:'POST',headers:{'Content-Type':'application/json'},
        signal:controller.signal, body:JSON.stringify({agent, prompt, session:latest.current.session ?? undefined,
          model:cliModel, effort:agent === 'antigravity' ? undefined : setting.effort || undefined, mode:setting.mode,
          ...(setting.boost ? {boost:true} : {})})});
      if (!response.ok || !response.body) throw Error((await response.json().catch(()=>null))?.error || '보내지 못했습니다.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', finished = false;
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value,{stream:true});
        let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0,at); buffer = buffer.slice(at+1);
          let item; try { item = JSON.parse(line); } catch { continue; }
          if (item.type === 'session') edit(c=>({...c, session:item.id, sessions:{...c.sessions, [agent]:item.id}}));
          if (item.type === 'usage') { const context = {used:item.used, window:item.window, model:item.model}; edit(c=>({...c, context, contexts:{...c.contexts, [agent]:context}})); }
          if (item.type === 'delta') patchLast(t=>({...t, text:t.text + item.text}));
          if (item.type === 'final') { finished = true;
            patchLast(t=>({...t, text:item.text || t.text, state:'done'}));
            if (item.session) edit(c=>({...c, session:item.session, sessions:{...c.sessions, [agent]:item.session}})); }
          if (item.type === 'error') { finished = true;
            patchLast(t=>({...t, state:'error', error:item.message, needsLogin:Boolean(item.login)})); }
        }
      }
      if (!finished) patchLast(t=>({...t, state:'error', error:'답변이 중간에 끊겼습니다.'}));
    } catch (failure) {
      patchLast(t=>({...t, state:controller.signal.aborted ? 'stopped' : 'error',
        error:controller.signal.aborted ? undefined : failure.message}));
    } finally {
      if (active.current === controller) active.current = null;
      setBusy(false);
      // This agent's session now knows the conversation up to here.
      edit(c=>({...c, updatedAt:Date.now(), seen:{...c.seen, [agent]:c.turns.length}}));
      persist(latest.current);
      refresh();
    }
  }

  // Near the limit: ask the agent for a hand-over summary, then continue in a new conversation.
  async function carryOver() {
    if (busy || !conversation.session) return;
    setCarrying(true);
    try {
      const response = await fetch('/api/agents/turn',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({agent, session:conversation.session, model:agent === 'antigravity' ? undefined : setting.model || undefined,
          mode:setting.mode, prompt:'지금까지의 대화를 새 대화로 넘길 요약으로 만들어라. 사용자의 목표, 확인된 사실과 숫자, 정한 것, 남은 질문을 15줄 이내 한국어 목록으로. 다른 말은 쓰지 마라.'})});
      const text = await response.text();
      const final = text.split('\n').map(l=>{ try { return JSON.parse(l); } catch { return null; } }).find(e=>e?.type === 'final');
      if (!final?.text) throw Error();
      setConversation({...blank(agent), title:(conversation.title || '대화') + ' (이어서)', carry:final.text.trim()});
      setView('chat');
    } catch { setStatusError('요약을 받지 못했습니다. 새 대화를 직접 시작해 주세요.'); }
    finally { setCarrying(false); }
  }
  const level = contextLevel(conversation.context);
  // Only on an analysis page (the centre listens for ‘madbi:run-analysis’).
  const [canAnalyze,setCanAnalyze] = useState(false);
  useEffect(()=>{ const check = ()=>setCanAnalyze(Boolean(document.querySelector('.ai-analysis'))); check();
    const t = setInterval(check, 2000); return ()=>clearInterval(t); },[]);

  // ‘노트북에서 보기’: the open notebook scrolls to the cell; a cell of another analysis opens that analysis with this conversation.
  function revealCell(owner, id) {
    if (owner === analysisId && canAnalyze) return window.dispatchEvent(new CustomEvent('madbi:reveal-cell',{detail:{id}}));
    window.location.href = '/analysis/' + owner + '?' + new URLSearchParams({chat:latest.current.id, cell:id});
  }
  const analyzing = Boolean(analyzeOn && analysisId && canAnalyze);
  // Cells of another analysis (a reopened conversation) are fetched once.
  const wanted = [...new Set(conversation.turns.map(t=>t.analysis?.analysisId).filter(Boolean))].filter(id=>!notebooks[id]).join(',');
  useEffect(()=>{ for (const id of wanted ? wanted.split(',') : []) json(`/api/analyses/${id}/ai-runs`).then(runs=>setNotebooks(n=>n[id] ? n : {...n, [id]:Array.isArray(runs) ? runs : []})); },[wanted]);

  return <div className="agent-chat">
    <div className="agent-head">
      <button type="button" className="agent-head-mark" aria-expanded={picker} aria-label={'에이전트 바꾸기 · 지금: '+info.name}
        title="에이전트 바꾸기 (Codex · Claude Code · Antigravity)" onClick={()=>setPicker(!picker)}><AgentMark id={agent} size={24}/></button>
      <div><strong title={conversation.title}>{conversation.title || '새 대화'}</strong> <ContextMeter usage={conversation.context}/>
        <small>{info.name} · {state ? (state.installed ? (state.signedIn === false ? '로그인 필요' : koDetail(state.detail) || '이 Mac의 로그인 사용') : 'CLI 미설치')
          : statusError || '상태 확인 중…'}</small></div>
      <button type="button" className="icon-button" aria-pressed={view === 'list'} title="대화 목록"
        onClick={()=>{ setView(view === 'list' ? 'chat' : 'list'); refreshList(); }}><ListIcon/></button>
      <button type="button" className="icon-button" title="새 대화" disabled={busy}
        onClick={()=>{ setConversation(blank(agent)); setView('chat'); }}><PlusIcon/></button>
      {onClose && <button type="button" className="agent-new" onClick={onClose}>{closeLabel}</button>}
    </div>

    {view === 'list' ? <div className="agent-list" role="list" aria-label="대화 목록">
      {list.length === 0 && <p className="agent-empty"><small>아직 저장된 대화가 없습니다.</small></p>}
      {list.map(item=><div role="listitem" key={item.id} className="agent-list-item" aria-current={item.id === conversation.id || undefined}>
        <button type="button" onClick={()=>open(item.id)} disabled={busy}>
          <AgentMark id={item.agent} size={18}/><span>{item.title || '제목 없음'}<small>{when(item.updatedAt)} · {Math.ceil(item.count/2)}번 주고받음</small></span>
        </button>
        <button type="button" className="icon-button" title="대화 삭제" aria-label={'대화 삭제: '+item.title}
          disabled={busy && item.id === conversation.id} onClick={()=>remove(item.id)}><Icon name="x" size={14}/></button>
      </div>)}
    </div> : <div className="agent-log" ref={log} role="log" aria-live="polite">
      {conversation.carry && <details className="carry-note"><summary>이전 대화 요약을 이어받음 (첫 질문에 함께 보냄)</summary><p>{conversation.carry}</p></details>}
      {conversation.turns.length === 0 && <div className="agent-empty">
        <p>{analyzing ? `분석할 내용을 말로 적으면 ${info.name}가 코드를 짜서 이 Mac에서 실행하고, 표·차트·해석을 여기에 보여 줍니다.` : `${info.name}에게 질문하면 이 Mac에 로그인된 ${info.name} CLI가 답합니다.`}</p>
        {analyzing && <p><small>“매출 분석해 줘”처럼 넓게 물어도, “지역별 비중을 도넛으로”처럼 콕 집어 물어도 됩니다. 결과는 가운데 노트북에 쌓입니다.</small></p>}
        <p><small>사용량은 로그인한 계정의 요금제에서 차감됩니다.</small></p>
      </div>}
      {conversation.turns.map((turn,index)=>turn.role === 'user'
        ? <div key={index} className="bubble-user">{turn.text}{turn.attached && <small>현재 결과 첨부함</small>}
            {turn.wiki?.length > 0 && <small>위키 참고 · {turn.wiki.join(', ')}</small>}
            {turn.compare && <small>비교 근거 · {turn.compare.label}{groupLabel(turn.compare.group) && ' · '+groupLabel(turn.compare.group)}</small>}
            {turn.handoff > 0 && <small>{AGENTS[turn.agent]?.name}에게 앞의 다른 에이전트 문답 {turn.handoff}개를 함께 전달함</small>}
            {canAnalyze && !conversation.turns[index+1]?.analysis && <button type="button" className="bubble-action" disabled={busy}
              title="같은 질문을 가운데 분석으로 실행해 코드·차트·표가 있는 셀을 만듭니다"
              onClick={()=>window.dispatchEvent(new CustomEvent('madbi:run-analysis',{detail:{question:turn.text, agent}}))}>분석 셀로 실행 →</button>}</div>
        : <div key={index} className={'bubble-agent' + (turn.state === 'error' ? ' is-error' : '') + (turn.analysis ? ' has-cells' : '')}>
            {turn.analysis?.plan && turn.analysis.kind === 'pipeline' && <small className="chat-plan-kind">파이프라인 · {turn.analysis.start ? `셀 ${String(turn.analysis.start).padStart(2,'0')}의 결과에서 시작 · ` : ''}각 단계가 앞 단계의 결과를 이어받습니다</small>}
            {turn.analysis?.plan && <ol className="chat-plan" aria-label={turn.analysis.kind === 'pipeline' ? '파이프라인 단계' : '분석 계획'}>{turn.analysis.plan.map((q,i)=>
              { const mark = turn.analysis.marks ? turn.analysis.marks[i] : turn.analysis.skipped.length ? 'unknown' : i < turn.analysis.cells.length ? 'done' : 'wait';
                return <li key={i} className={mark === 'done' ? 'is-done' : mark === 'skipped' || mark === 'failed' ? 'is-failed' : ''}>{q}{mark === 'skipped' && <small> · 건너뜀</small>}{mark === 'failed' && <small> · 실행 실패</small>}</li>; })}</ol>}
            {turn.analysis?.cells.map(cell=>{ const runs = notebooks[turn.analysis.analysisId], at = runs?.findIndex(r=>r.id === cell.id) ?? -1;
              return runs ? <CellCard key={cell.id} run={runs[at]} number={at+1} revised={cell.revised} proposed={cell.proposed} showAnswer={!cell.proposed} onReveal={id=>revealCell(turn.analysis.analysisId, id)}/> : null; })}
            {turn.analysis?.skipped.map((line,i)=><small key={i}>건너뜀: {line}</small>)}
            {/* One cell: its answer is inside the card (turn.text keeps a copy for other agents). A plan: the summary goes below the cards. */}
            {turn.text && (!turn.analysis || turn.analysis.plan || turn.analysis.specialist) ? <Markdown text={turn.text}/> : null}
            {turn.analysis?.specialist && turn.state !== 'streaming' && <span className="chat-run-actions">
              {!turn.analysis.missing?.length && turn.analysis.inputs && <button type="button" className="small primary" disabled={busy || turn.analysis.ran || turn.analysis.analysisId !== analysisId}
                title={turn.analysis.analysisId !== analysisId ? '이 제안을 받은 분석을 열어야 실행할 수 있습니다' : '위 설정으로 바로 계산합니다(결과는 노트북 셀로 저장)'}
                aria-label={`${turn.analysis.specialistName ?? '전문 에이전트'} ${turn.analysis.ran ? '실행함' : '실행'}`}
                onClick={()=>runSpecialist(index)}>{turn.analysis.ran ? '실행함' : '실행'}</button>}
              <button type="button" className="small" disabled={turn.analysis.analysisId !== analysisId}
                title="입력 창을 열어 설정을 직접 고칩니다(아직 실행하지 않음)"
                aria-label={`${turn.analysis.specialistName ?? '전문 에이전트'} 직접 설정`}
                onClick={()=>window.dispatchEvent(new CustomEvent('madbi:specialist-open',{detail:{id:turn.analysis.specialist, proposal:`${conversation.id}:${index}`, ...(turn.analysis.inputs ? {inputs:turn.analysis.inputs, cell:turn.analysis.cell ?? undefined} : {})}}))}>직접 설정</button>
              {turn.analysis.runError && <small className="error">{turn.analysis.runError}</small>}
            </span>}
            {turn.analysis?.specialist && turn.state !== 'streaming' && expert !== turn.analysis.specialist && turn.analysis.analysisId === analysisId && specialists.some(s=>s.id === turn.analysis.specialist) &&
              <button type="button" className="small" title="켜 두면 다음 요청도 이 전문 에이전트로 실행합니다(끌 때까지)" onClick={()=>setExpert(turn.analysis.specialist)}>이 전문 모드로 이어가기</button>}
            {turn.state === 'streaming' && (turn.analysis ? <span className="typing">{turn.status ?? '분석 중…'}</span> : !turn.text && <span className="typing">답변 작성 중…</span>)}
            {canAnalyze && turn.state !== 'streaming' && codeBlocks(turn.text).map((block,i)=><button type="button" key={i} className="bubble-action"
              title="이 코드를 가운데 ‘+ 코드’ 편집칸에 넣습니다(확인한 뒤 실행)"
              onClick={()=>window.dispatchEvent(new CustomEvent('madbi:code-cell',{detail:block}))}>{block.language === 'sql' ? 'SQL' : 'Python'} 코드를 셀 편집칸으로 →</button>)}
            {turn.compare && turn.state !== 'streaming' && turn.text && <button type="button" className="evidence-link"
              title={`회차 ${turn.compare.previousNumber ?? '?'} → ${turn.compare.currentNumber ?? '?'} · ${turn.compare.label}${groupLabel(turn.compare.group) ? ' · '+groupLabel(turn.compare.group) : ''} — 이 답변을 보낼 때의 비교 대상을 엽니다`}
              onClick={()=>openEvidence(turn.compare)}>근거 {turn.compare.rowTotal.toLocaleString('ko-KR')}건 보기
              <span>{groupLabel(turn.compare.group) || turn.compare.label}</span></button>}
            {turn.state !== 'streaming' && (turn.model || turn.agent) && <small className="bubble-model">{AGENTS[turn.agent ?? agent]?.name}{turn.model ? ' · ' + turn.model : ''}</small>}
            {turn.error && <small role="alert">{turn.error}</small>}
            {turn.needsLogin && <button type="button" className="agent-login" onClick={()=>login(agent)}>
              {info.name} 로그인 {agent === 'antigravity' ? '(터미널 열기)' : '(브라우저 열기)'}</button>}
            {turn.state === 'stopped' && <small>중단됨</small>}
          </div>)}
    </div>}

    {picker && <div className="agent-picker" role="listbox" aria-label="에이전트 선택">
      <small>에이전트</small>
      {ORDER.map(id=>{
        const s = status?.[id];
        return <button type="button" role="option" key={id} aria-selected={id === agent}
          disabled={busy || (s && !s.installed)} onClick={()=>chooseAgent(id)}>
          <AgentMark id={id}/><span>{AGENTS[id].name}<small>{!s ? '' : !s.installed ? '설치 안 됨'
            : s.signedIn === false ? '로그인 필요' : s.signedIn ? '로그인됨' : '이 Mac의 로그인 사용'}</small></span>
          {id === agent ? <b aria-hidden="true"><Icon name="check" size={14}/></b> : <i aria-hidden="true"><Icon name="chevron-right" size={14}/></i>}
        </button>;
      })}
      <div className="agent-picker-foot">
        <button type="button" onClick={refresh}>상태 다시 확인</button>
        <button type="button" onClick={()=>login(agent)}>{info.name} 로그인</button>
      </div>
    </div>}

    {level !== null && level >= .7 && view === 'chat' && <div className={'context-warn' + (level >= .85 ? ' is-danger' : '')}>
      컨텍스트가 {Math.round(level*100)}% 찼습니다. {level >= .85 ? '곧 앞부분이 잘리거나 답이 흐려질 수 있습니다.' : ''}
      <button type="button" disabled={busy || carrying} onClick={carryOver}>{carrying ? '요약 받는 중…' : '요약해서 새 대화로 이어가기'}</button>
    </div>}
    <form className="agent-composer" onSubmit={send}>
      {(mode[2] === 'danger' || setting.boost) && <p className="agent-warn">
        {mode[2] === 'danger' && <>주의 · {mode[1]}: {mode[3]}. </>}{setting.boost && <>부스트 · {info.boost}.</>}</p>}
      {analysisId && canAnalyze && <label className="agent-attach agent-analyze" title="켜면 질문을 분석으로 실행합니다: 에이전트가 SQL·Python 코드를 짜고 원본 전체로 계산해 표·차트·해석을 만들고 노트북 셀로 저장합니다. 계산이 필요 없는 질문은 글로 답합니다. 끄면 항상 글로만 답합니다."><input type="checkbox" checked={analyzeOn} disabled={busy}
        onChange={event=>setAnalyzeOn(event.target.checked)}/> <b>분석으로 실행</b></label>}
      {/* What travels with a question, folded into one line. The count shows how many are on. */}
      <details className="agent-context"><summary>함께 보내는 정보 <b>{[analysisId && useSchema, analysisId && useCells, useWiki].filter(Boolean).length}</b>
        <small>{[analysisId && useSchema && '원본 표', analysisId && useCells && '셀 요약', useWiki && '위키'].filter(Boolean).join(' · ') || '없음'}</small></summary>
      {analysisId && <label className="agent-attach"><input type="checkbox" checked={useSchema} disabled={busy}
        onChange={event=>setUseSchema(event.target.checked)}/> 원본 표 정보(열·행 수·앞 5행) 함께 보냄</label>}
      {analysisId && <label className="agent-attach" title="셀마다 제목·질문·결과 앞 5행·해석·전문 에이전트 결과를 보냅니다(질문마다 토큰이 늘어남)"><input type="checkbox" checked={useCells} disabled={busy}
        onChange={event=>setUseCells(event.target.checked)}/> 분석 셀 요약(노트북) 함께 보냄</label>}
      <label className="agent-attach"><input type="checkbox" checked={useWiki} disabled={busy}
        onChange={event=>setUseWiki(event.target.checked)}/> 위키 참고 (관련 페이지를 함께 보냄)</label>
        {analyzing && <small className="agent-context-note">분석으로 실행할 때: 코드를 쓰는 데 필요한 열 이름·형식, 노트북 셀의 제목·질문, 실행한 결과 표는 항상 에이전트에게 갑니다. ‘원본 표 정보’를 끄면 값 예시와 앞부분 행을, ‘위키 참고’를 끄면 위키를 보내지 않습니다. 결과를 첨부했거나 비교 근거를 고른 질문은 글로 답합니다.</small>}
      </details>
      {current && <label className="agent-attach"><input type="checkbox" checked={attach} disabled={busy}
        onChange={event=>setAttach(event.target.checked)}/>
        현재 결과 첨부 · {current.label ?? current.question} ({current.rows?.length ?? 0}행)</label>}
      {target && <label className="agent-attach agent-compare" title="질문과 함께 이 그룹의 이전·현재 값, 차이, 영향을 준 행을 보냅니다. 풀면 연결이 끊깁니다."><input type="checkbox" checked disabled={busy}
        onChange={()=>setTarget(null)}/> <span>비교 근거 · <b>{target.label}</b>{groupLabel(target.group) && ' · '+groupLabel(target.group)}</span></label>}
      {analysisId && analyzing && !target && specialists.length > 0 && <div className={'agent-expert' + (expertSpec ? ' is-on' : '')}>
        <label><span>전문 모드</span><select aria-label="전문 모드" value={expert ?? ''} disabled={busy} onChange={e=>setExpert(e.target.value || null)}>
          <option value="">끔 · 일반 분석</option>{specialists.filter(s=>s.shown || s.id === expert).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {expertSpec && <button type="button" className="small" disabled={busy} onClick={()=>setExpert(null)}>끄기</button>}
        {expertSpec && <small>켜져 있는 동안 {expertSpec.name.split(' · ')[0]}에 맞는 요청은 설정을 대화로 정해 실행합니다. 표·차트 같은 일반 요청도 그대로 할 수 있어요.</small>}</div>}
      {analysisId && canAnalyze && cleanCell && <div className="agent-expert agent-read">
        <label title="정리한 데이터 셀이 있을 때, 새 분석과 전문 에이전트가 어느 표를 읽을지 정합니다"><span style={{whiteSpace:'nowrap'}}>읽을 자료</span><select aria-label="읽을 자료" value={readFrom} disabled={busy} onChange={e=>setReadFrom(e.target.value)}>
          <option value="clean">정리본 · 셀 {String(cleanCell.number).padStart(2,'0')}</option><option value="raw">정리 전 원본</option><option value="auto">에이전트가 고름</option></select></label>
        <small>{readFrom === 'clean' ? '질문에 ‘원본’이라고 쓰면 그 질문만 원본을 읽습니다.' : readFrom === 'raw' ? '질문에 ‘정리본’이라고 쓰면 그 질문만 정리본을 읽습니다.' : '어느 쪽을 읽었는지는 셀에 표시됩니다.'}</small></div>}
      {analysisId && canAnalyze && (()=>{ const why = !analyzeOn ? '‘분석으로 실행’을 켜면 쓸 수 있습니다' : target ? '‘비교 근거’를 풀면 쓸 수 있습니다' : expertSpec ? '전문 모드를 끄면 쓸 수 있습니다' : '';
        return <div className={'agent-expert agent-pipe' + (pipe && !why ? ' is-on' : '')}>
        <label title="켜 두면 요청을 ‘정리 → 계산 → 그림’처럼 이어지는 단계로 나눠 차례로 실행합니다(끌 때까지)"><input type="checkbox" checked={pipe && !why} disabled={busy || Boolean(why)} onChange={e=>setPipe(e.target.checked)}/><span>파이프라인 모드</span></label>
        {why ? <small>{why}</small> : pipe && <small>요청을 이어지는 단계로 나눠 차례로 실행합니다. 각 단계는 앞 단계의 결과를 받아 쓰고, 단계마다 셀이 하나씩 생깁니다. 예: “2024년 경기만 남기고, 팀별 평균 득점을 구해서, 높은 순으로 막대 차트”</small>}</div>; })()}
      {sendError && <p className="agent-warn" role="alert">{sendError}</p>}
      {queue.length > 0 && <ol className="agent-queue" aria-label="대기 중인 요청">{queue.map((q,i)=><li key={i}><span>대기 {i+1}</span><p title={q}>{q}</p>
        <button type="button" aria-label={'대기 '+(i+1)+' 취소'} title="이 요청 취소" onClick={()=>setQueue(list=>list.filter((_,k)=>k !== i))}>×</button></li>)}</ol>}
      <div className={'agent-input' + ((expertSpec || pipe) && analyzing && !target ? ' is-expert' : '')}>
        <textarea ref={input} value={draft} rows={2} maxLength={8000} placeholder={busy ? '다음 요청 · Enter로 대기에 추가' : expertSpec && analyzing && !target ? expertSpec.name.split(' · ')[0] + '에게 요청 · Enter로 보내기' : pipe && analyzing && !target ? '차례로 할 일 · Enter로 보내기' : analyzing && !target ? '분석할 내용 · Enter 또는 ⌘Enter로 보내기' : '질문 · Enter 또는 ⌘Enter로 보내기'}
          onChange={event=>setDraft(event.target.value)}
          onKeyDown={event=>{ if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) send(event); }}/>
        {busy ? <button type="button" className="agent-send" onClick={stop} aria-label="답변 중단" title="중단"><Icon name="stop"/></button>
          : <button type="submit" className="agent-send" disabled={!draft.trim() || (agent === 'antigravity' && agyNames === null)}
              aria-label="보내기" title={agent === 'antigravity' && agyNames === null ? '모델 목록을 불러오는 중입니다' : '보내기'}><Icon name="arrow-up"/></button>}
      </div>
      <div className="agent-controls">
        <button type="button" className="agent-which" aria-expanded={picker} aria-label={'에이전트: '+info.name}
          title={'에이전트 바꾸기 · 지금: '+info.name} onClick={()=>setPicker(!picker)}><AgentMark id={agent} size={18}/><Icon name="chevron-down" size={12}/></button>
        {models.length > 0 ? <select className="agent-select agent-model" aria-label="모델" title="모델" value={setting.model} disabled={busy}
          style={fit(model?.[1])}
          onChange={event=>{ const next = models.find(m=>m[0] === event.target.value);
            change({model:next[0], effort:next[2].includes(setting.effort) ? setting.effort : next[3]}); }}>
          {models.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
          : <span className="agent-select">{agent === 'antigravity' && agyNames === null ? '모델 불러오는 중…' : '기본 모델'}</span>}
        {efforts.length > 0 && <label className="agent-chip" title="추론 강도"><BrainIcon/>
          <select className="agent-select" aria-label="추론 강도" value={setting.effort} disabled={busy} style={fit(EFFORT_LABEL[setting.effort])}
            onChange={event=>change({effort:event.target.value})}>
            {efforts.map(value=><option key={value} value={value}>{EFFORT_LABEL[value]}</option>)}</select></label>}
        <label className="agent-chip" title={'권한 · ' + mode[3]} data-tier={mode[2]}><ShieldIcon tier={mode[2]}/>
          <select className="agent-select" aria-label="권한" value={setting.mode} disabled={busy} style={fit(mode[1])}
            onChange={event=>change({mode:event.target.value})}>
            {info.modes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        {info.boost && <button type="button" className="agent-boost" aria-pressed={setting.boost} aria-label="부스트"
          disabled={busy || (agent === 'claude' && !model?.[4])}
          title={agent === 'claude' && !model?.[4] ? '이 모델은 Fast 모드를 지원하지 않습니다' : '부스트 · ' + info.boost}
          onClick={()=>change({boost:!setting.boost})}><ZapIcon/></button>}
      </div>
    </form>
  </div>;
}
