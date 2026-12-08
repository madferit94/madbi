'use client';

import {useEffect, useId, useRef, useState} from 'react';
import {useWindowDrafts} from './WindowDrafts';
import ProviderMark from './ProviderMark';
import CodexAppLogin from './CodexAppLogin';
import CodexFixedTrial from './CodexFixedTrial';
import {resultAttachment} from '../lib/confirmed-result-question.mjs';

const providers = {
  codex:{name:'Codex',statusUrl:'/api/providers/codex/chat',chatUrl:'/api/providers/codex/chat'},
  claude:{name:'Claude Code',statusUrl:'/api/providers/claude/status',documentation:'https://code.claude.com/docs/en/legal-and-compliance'},
  antigravity:{name:'Antigravity',statusUrl:'/api/providers/antigravity/status',chatUrl:'/api/providers/antigravity/chat'},
};
const local = {mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store'};
const checking = {phase:'checking', message:'대화 연결 상태를 확인하고 있습니다.'};
const unknown = {phase:'unknown', message:'연결 확인 오류 · 로컬 서버 상태를 다시 확인해 주세요.'};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const matchesProvider = (data,id) => data?.provider === id && data.mode === 'live';

function blocked(data,providerId) {
  if (!matchesProvider(data,providerId) || data.status !== 'blocked' || data.canOpen !== false ||
      data.canSend !== false || data.sessionId !== null) return null;
  const reason = data.reason === 'tool_isolation_unverified'
    ? '도구 실행 차단을 확인할 수 없어 대화를 열 수 없습니다.' : (providerId === 'antigravity' && typeof data.reason === 'string' ? data.reason : '로컬 서버가 대화 연결을 차단했습니다.');
  const auth = data.authStatus === 'authenticated' ? '공식 로그인 확인. ' :
    data.authStatus === 'unverified' ? '계정 인증 미확인. ' : '';
  return {phase:'blocked', message:auth+reason};
}

async function post(endpoint, body, signal) {
  const response = await fetch(endpoint,{...local,signal,method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body)});
  return {ok:response.ok, status:response.status, data:await response.json()};
}

function shareText(attachment) {
  if (!attachment) return null;
  if (attachment.kind === 'sql') {
    return JSON.stringify({열:attachment.columns, 행:attachment.rows,
      ...(attachment.truncated ? {범위:'화면에 표시된 행'} : {})});
  }
  return JSON.stringify({열:attachment.columnName, 합계:attachment.sum, 단위:attachment.unit ?? null,
    ...(Object.hasOwn(attachment,'count') ? {개수:attachment.count} : {})});
}

function ShareScope({attachment}) {
  const sql = attachment.kind === 'sql';
  const metrics = Object.hasOwn(attachment,'count') ? '합계·개수·단위' : '합계·단위';
  return <div aria-label="선택한 결과의 공유 범위" role="group">
    <p><strong>{sql ? 'SQL' : 'Python'} 공유 범위</strong>{' · '}
      {sql ? <>{attachment.columns.join(', ')} · {attachment.truncated ? '처음 ' : ''}{attachment.rows.length}행</>
        : <>{attachment.columnIndex + 1}번째 열 ‘{attachment.columnName}’ · {metrics} 요약만</>}</p>
    <p>셀 {attachment.cellId} · 선택한 실행 {attachment.executionId}</p>
  </div>;
}

function ComposerControls({providerId, connection, onProviderChange, focusSelection}) {
  const selector = useRef(null);
  const reasonId = useId();
  useEffect(()=>{
    if (focusSelection.current === providerId) {
      selector.current?.focus({preventScroll:true});
      focusSelection.current = null;
    }
  },[providerId,focusSelection]);

  let reason = '현재 대화에서 모델과 추론 강도 설정을 제공하지 않습니다.';
  if (connection.phase === 'unsupported') reason = '이 공급자는 앱 내 대화를 지원하지 않습니다.';
  else if (connection.phase === 'blocked') reason = '대화가 차단되어 설정을 확인할 수 없습니다.';
  else if (connection.phase === 'checking' || connection.phase === 'opening') reason = '대화 상태를 확인하는 중입니다.';
  else if (connection.phase === 'unknown') reason = '연결 상태를 확인할 수 없습니다.';
  return <>
    <div className="composer-controls" role="group" aria-label="대화 설정">
      <label className="composer-agent"><ProviderMark id={providerId}/>
        <select ref={selector} aria-label="에이전트" value={providerId} onChange={event=>onProviderChange(event.target.value)}>
          {Object.entries(providers).map(([id,provider])=><option key={id} value={id}>{provider.name}</option>)}
        </select>
      </label>
      <select aria-label="세부 모델" aria-describedby={reasonId} disabled><option>모델</option></select>
      <select aria-label="추론 강도" aria-describedby={reasonId} disabled><option>추론 강도</option></select>
    </div>
    <small className="composer-setting-reason" id={reasonId}>{reason}</small>
  </>;
}

function Thread({results,providerId,visible,candidate,onCandidateHandled,turns,setTurns,onProviderChange,focusSelection}) {
  const provider = providers[providerId];
  const [connection,setConnection] = useState(checking);
  const drafts = useWindowDrafts();
  const [draft,setDraft] = useState(() => drafts?.text.get(providerId) ?? '');
  function editDraft(value) {
    drafts?.text.set(providerId,value);
    setDraft(value);
  }
  const [operation,setOperation] = useState(null);
  const active = useRef(null);
  const [choice,setChoice] = useState('');
  const [approval,setApproval] = useState(null);
  const draftField = useRef(null);
  const composing = useRef(false);
  const compositionTimer = useRef(null);
  useEffect(()=>()=>clearTimeout(compositionTimer.current),[]);
  function finishComposition(event) {
    editDraft(event.currentTarget.value);
    setApproval(null);
    clearTimeout(compositionTimer.current);
    compositionTimer.current = setTimeout(()=>{composing.current = false;},0);
  }
  function changeDraftProvider(id) {
    if (composing.current) {
      draftField.current?.focus({preventScroll:true});
      return;
    }
    onProviderChange(id);
  }
  useEffect(() => {
    if (!visible || !candidate) return;
    if (results.includes(candidate)) {
      setChoice(candidate.executionId);
      setApproval(null);
      draftField.current?.focus({preventScroll:true});
    }
    onCandidateHandled(null);
  }, [candidate, visible, results, onCandidateHandled]);
  const selected = results.find(result=>result.executionId === choice);
  if (approval && (!visible || approval.result !== selected)) setApproval(null);
  const attachment = selected ? resultAttachment(
    selected.resultKind === 'trusted-python-column-summary' ? 'python' : 'sql', selected
  ) : null;
  const excerpt = shareText(attachment);
  const question = choice && excerpt ? draft.trim()+'\n\n공유할 셀 결과\n'+excerpt : draft.trim();
  const approved = Boolean(selected && approval?.result === selected && approval.question === question);
  const canSubmit = Boolean(draft.trim() && (!choice || approved));
  const tooLong = new TextEncoder().encode(question).length > 4000;

  function begin(kind, requestId) {
    if (active.current) return null;
    const attempt = {kind,requestId,controller:new AbortController()};
    active.current = attempt;
    setOperation(kind);
    return attempt;
  }
  function finish(attempt) {
    if (active.current !== attempt) return;
    active.current = null;
    setOperation(null);
  }
  function updateTurn(requestId,outcome) {
    setTurns(previous=>previous.map(turn=>turn.requestId===requestId ? {...turn,...outcome} : turn));
  }

  async function check() {
    const attempt = begin('check');
    if (!attempt) return;
    setConnection(checking);
    try {
      const response = await fetch(provider.statusUrl,{...local,signal:attempt.controller.signal});
      const data = await response.json();
      if (active.current !== attempt) return;
      if (!provider.chatUrl) {
        const confirmed = response.ok && data?.providerId === providerId &&
          ['blocked','unsupported'].includes(data.status) && data.canLogin === false &&
          data.canSend === false && typeof data.reason === 'string' && data.reason.trim();
        setConnection(confirmed ? {phase:data.status,message:data.reason,
          help:data.documentationUrl === provider.documentation ? provider.documentation : undefined} : unknown);
        return;
      }
      const ready = response.ok && matchesProvider(data,providerId) && data.status === 'ready' &&
        data.authStatus === 'authenticated' && data.canOpen === true;
      setConnection(ready ? {phase:'ready',message:'공식 로그인 확인 · 대화를 열 수 있습니다.'}
        : blocked(data,providerId) ?? unknown);
    } catch { if (active.current === attempt) setConnection(unknown); }
    finally { finish(attempt); }
  }
  useEffect(()=>{
    check();
    return ()=>{
      if (active.current?.kind === 'send') {
        updateTurn(active.current.requestId,{notice:'답변 대기 종료 · 서버의 처리 여부는 미확인입니다.'});
      }
      active.current?.controller.abort();
      active.current = null;
    };
  },[]);

  async function open() {
    if (!visible || !provider.chatUrl || connection.phase !== 'ready') return;
    const attempt = begin('open');
    if (!attempt) return;
    setConnection({phase:'opening',message:provider.name+' 대화를 열고 있습니다.'});
    try {
      const {ok,data} = await post(provider.chatUrl,{action:'open'},attempt.controller.signal);
      if (active.current !== attempt) return;
      if (ok && matchesProvider(data,providerId) && data.status === 'connected' && data.authStatus === 'authenticated' &&
          data.canSend === true && typeof data.sessionId === 'string' && uuid.test(data.sessionId)) {
        setConnection({phase:'connected',sessionId:data.sessionId,message:provider.name+' 대화 연결됨'});
      } else setConnection(blocked(data,providerId) ?? unknown);
    } catch { if (active.current === attempt) setConnection(unknown); }
    finally { finish(attempt); }
  }

  async function send(event) {
    event.preventDefault();
    if (composing.current || !visible || !provider.chatUrl || active.current || connection.phase !== 'connected' || !canSubmit || tooLong) return;
    const {sessionId} = connection;
    const requestId = crypto.randomUUID();
    const attempt = begin('send',requestId);
    editDraft('');
    setChoice('');
    setApproval(null);
    const source = approved ? {
      cellId:selected.cellId, executionId:selected.executionId, sourceId:selected.sourceId,
      inputVersion:selected.inputVersion, codeVersion:selected.codeVersion,
    } : null;
    setTurns(previous=>[...previous,{providerId,providerName:provider.name,sessionId,requestId,question,source,notice:'답변 대기 중'}]);
    try {
      const {ok,status,data} = await post(provider.chatUrl,{action:'send',sessionId,requestId,question},attempt.controller.signal);
      if (active.current !== attempt) return;
      if (ok && matchesProvider(data,providerId) && data.status === 'answered' && data.sessionId === sessionId &&
          data.requestId === requestId && typeof data.answer === 'string' && data.answer.trim()) {
        updateTurn(requestId,{answer:data.answer});
      } else if (status === 423 && blocked(data,providerId) && data.requestId === requestId) {
        updateTurn(requestId,{notice:'미전송 · 서버에서 차단했습니다.'});
        setConnection(blocked(data,providerId));
      } else if (status === 400 && matchesProvider(data,providerId) && data.status === 'rejected' && data.reason === 'bad_request') {
        updateTurn(requestId,{notice:'미전송 · 서버가 질문 형식을 거절했습니다.'});
      } else if (status === 409 && matchesProvider(data,providerId) && data.requestId === requestId &&
          data.status === 'rejected' && data.reason === 'session_unavailable_or_busy') {
        updateTurn(requestId,{notice:'미전송 · 세션을 사용할 수 없거나 다른 요청이 처리 중입니다.'});
        setConnection(unknown);
      } else {
        setConnection(unknown);
        updateTurn(requestId,{notice:'이 질문에 대응하는 답변을 확인하지 못했습니다.'});
      }
    } catch {
      if (active.current === attempt) {
        setConnection(unknown);
        updateTurn(requestId,{notice:'연결 오류 · 전송 결과를 확인하지 못했습니다.'});
      }
    } finally { finish(attempt); }
  }

  function stopWaiting() {
    const attempt = active.current;
    if (!attempt || attempt.kind === 'check') return;
    finish(attempt);
    attempt.controller.abort();
    if (attempt.kind === 'send') {
      setConnection({phase:'unknown',message:'대기 취소 후 대화 연결 상태를 다시 확인해 주세요.'});
      updateTurn(attempt.requestId,{notice:'답변 대기 취소 · 서버의 처리 여부는 미확인입니다.'});
    } else setConnection({phase:'unknown',message:'열기 대기 취소 · 대화 생성 여부는 미확인입니다.'});
  }

  return <>
    <div className="thread-status"><p role="status">{connection.message}</p>
    {connection.help && <a href={connection.help} target="_blank" rel="noopener noreferrer">공식 지원 범위</a>}
    {connection.phase === 'ready'  && <button type="button" onClick={open}>대화 열기</button>}
    {['unknown','blocked','unsupported'].includes(connection.phase) &&
      <button type="button" onClick={check}>대화 연결 상태 다시 확인</button>}
    </div><div role="log" aria-label="질문과 답변">{!turns.length && <p>로그인 없이 질문 초안을 작성할 수 있습니다.</p>}{turns.map(turn=><article key={turn.requestId}>
      <strong>나 → <ProviderMark id={turn.providerId}/>{turn.providerName}</strong><p style={{whiteSpace:'pre-wrap'}}>{turn.question}</p>
      <details><summary>질문 제출 정보</summary>
        <p>대화 {turn.sessionId} · 질문 {turn.requestId}</p>
        {turn.source ? <p>셀 {turn.source.cellId} · 실행 {turn.source.executionId} · 원본 {turn.source.sourceId}
          {' '}· 입력판 {turn.source.inputVersion} · 코드판 {turn.source.codeVersion}</p> : <p>셀 첨부 없음</p>}
      </details>
      {turn.answer ? <><strong><ProviderMark id={turn.providerId}/>{turn.providerName}</strong><p style={{whiteSpace:'pre-wrap'}}>{turn.answer}</p></>
        : <p>{turn.notice}</p>}
    </article>)}</div>
    <form className="thread-composer" onSubmit={send}>
      <div className="composer-fields"><label>{connection.sessionId && turns.some(turn=>turn.sessionId === connection.sessionId) ? '후속 질문' : '질문'}<textarea ref={draftField} rows={3} value={draft}
        onCompositionStart={()=>{clearTimeout(compositionTimer.current); composing.current=true;}}
        onCompositionEnd={finishComposition}
        onChange={event=>{editDraft(event.target.value); setApproval(null);}}/></label>
      {visible && <ComposerControls providerId={providerId} connection={connection} onProviderChange={changeDraftProvider} focusSelection={focusSelection}/>}
      {(results.length > 0 || choice) && <label>공유할 셀 결과 <select value={choice}
        onChange={event=>{setChoice(event.target.value); setApproval(null);}}>
        <option value="">공유하지 않음</option>
        {choice && !selected && <option value={choice}>이전 결과 · 다시 선택 필요</option>}
        {results.map(result=><option key={result.executionId} value={result.executionId}>
          {result.columnName ?? result.columns?.join(' / ')} · 셀 {result.cellId} · 실행 {result.executionId}
        </option>)}
      </select></label>}
      {attachment && <ShareScope attachment={attachment}/>}
      {!choice && <p>셀 첨부 없음</p>}
      {choice && (!excerpt ? <p role="status">현재 셀 결과를 확인할 수 없습니다. 공유 범위를 다시 선택해 주세요.</p> :
        <section className="share-review" aria-label={provider.name+'에 보낼 내용'}>
          <p>원본 {selected.sourceId} · 입력판 {selected.inputVersion} · 코드판 {selected.codeVersion}</p>
          <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{question}</pre>
          <button type="button" disabled={approved || !draft.trim() || tooLong}
            onClick={()=>setApproval({result:selected,question})}>이 내용으로 공유 확인</button>
          {approved && <p role="status">공유 확인 완료 · 미발신</p>}
        </section>)}
      {tooLong && <p role="alert">질문은 UTF-8 기준 4,000바이트까지 보낼 수 있습니다.</p>}</div>
      <div className="composer-actions"><button disabled={!!operation || connection.phase !== 'connected' || !canSubmit || tooLong}>보내기</button>
      {(operation === 'send' || operation === 'open') &&
        <button type="button" onClick={stopWaiting}>{operation === 'send' ? '답변 대기 취소' : '열기 대기 취소'}</button>}
      </div>
    </form>
  </>;
}

export default function CodexChat({results = [],candidate,onCandidateHandled}) {
  const [accountRevision,setAccountRevision] = useState(0);
  const [history,setHistory] = useState({});
  function threadHistory(id) {
    return {turns:history[id] ?? [],setTurns:update=>setHistory(previous=>({
      ...previous,[id]:update(previous[id] ?? [])
    }))};
  }
  const drafts = useWindowDrafts();
  const [selection,setSelection] = useState(() => drafts?.provider ?? 'codex');
  const focusSelection = useRef(null);
  function selectProvider(id) {
    if (drafts) drafts.provider = id;
    focusSelection.current = id;
    setSelection(id);
  }
  return <section className="direct-thread" aria-label="에이전트 대화">
    <h2><ProviderMark id={selection}/>{providers[selection].name} 대화</h2>

    <details open className="chat-login" hidden={selection !== 'codex'}>
      <summary>Codex 계정</summary>
      <CodexAppLogin sharedStatus={drafts?.loginStatus} onAccountChange={()=>{setHistory(previous=>({...previous,codex:[]}));setAccountRevision(revision=>revision+1);}}/>
      {selection === 'codex' && <CodexFixedTrial key={accountRevision}/>}
    </details>
    <div className="thread-body" hidden={selection !== 'codex'}>
      <Thread onProviderChange={selectProvider} focusSelection={focusSelection} {...threadHistory('codex')} key={accountRevision} providerId="codex" visible={selection === 'codex'} results={results} candidate={candidate} onCandidateHandled={onCandidateHandled}/>
    </div>
    {selection !== 'codex' && <div className="thread-body"><Thread onProviderChange={selectProvider} focusSelection={focusSelection} {...threadHistory(selection)} key={selection} providerId={selection} visible results={results} candidate={candidate} onCandidateHandled={onCandidateHandled}/></div>}
  </section>;
}
