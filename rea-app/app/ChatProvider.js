'use client';

import ProviderMark from './ProviderMark';
import { useRef, useState } from 'react';
import { matchesResultQuestion } from '../lib/result-question-correlation.mjs';
import { ExecutionTable } from './CollaborationResult';

import { chatProviders, requestAccountConnection } from '../lib/account-connection.mjs';

import { applyAttemptStatus, canRequestCodexStart, latestOnly, nextCodexRequest, requestCodexStart, requestCodexStatus }
  from '../lib/request-codex-start.mjs';

// REA-154: state names only; no code, URL or token is shown from the status check.
const ATTEMPT_LABELS = {
  starting: '시작 중', awaitingUser: '공식 페이지 승인 대기', postLoginCheckRequired: '로그인 완료 알림 수신 · 사후 보호 검사 전',
  failed: '실패', cancelled: '취소됨', cancelledLocally: '로컬에서 취소됨', expired: '만료', busy: '다른 요청 진행 중',
  unconfirmed: '확인 불가', cleanupUnconfirmed: '정리 확인 불가', unknown: '이 화면이 시작한 시도를 확인할 수 없음',
};
import { listedModelId, providerModelOptions } from '../lib/provider-model-selection.mjs';
import { questionCellReference, submitFirstQuestion } from '../lib/first-provider-question.mjs';

function FirstQuestion({ providerId, providerName, providerMark, sessionId, modelId, modelName, sendQuestion, attachment, recordTurn }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState({ status: 'unsent' });
  const submitted = useRef(false);
  const reference = result.status === 'unsent' ? questionCellReference(attachment) : result.cell;
  const invalidAttachment = result.status === 'unsent' && attachment != null && !reference;
  const available = typeof sendQuestion === 'function' && !invalidAttachment;

  async function submit(event) {
    event.preventDefault();
    if (submitted.current || !available || !question.trim()) return;
    const questionId = crypto.randomUUID();
    submitted.current = true;
    const turn = { questionId, question, providerId, providerName, providerMark, modelId, modelName, cell: reference };
    recordTurn?.({ ...turn, status: 'pending' });
    setResult({ status: 'pending', cell: reference });
    const decision = await submitFirstQuestion({ providerId, sessionId, modelId, questionId, question, attachment }, sendQuestion);
    recordTurn?.({ ...turn, ...decision });
    setResult({ ...decision, cell: reference, providerId, providerName, modelName });
  }

  return <form onSubmit={submit}>
    {reference && <p>질문에 추가한 셀 {reference.cellId} · 저장된 초안 버전 {reference.codeVersion} ·
      {reference.resultKind === 'fixed-example' ? ' 고정 예제 결과' : ' 셀 코드 실행 결과'} 버전 {reference.resultVersion}</p>}
    <label>첫 질문 <textarea value={question} readOnly={result.status !== 'unsent'}
      onChange={event => setQuestion(event.target.value)}/></label>
    <button type="submit" disabled={!available || !question.trim() || result.status !== 'unsent'}>질문 보내기</button>
    <div role="status">{recordTurn && result.status !== 'unsent' ? '제출한 질문은 발화 기록에서 확인할 수 있습니다.'
      : result.status === 'answered'
      ? <><strong><ProviderMark id={result.providerId}/>{result.providerName} · {result.modelName} 답변</strong><p style={{ whiteSpace: 'pre-wrap' }}>{result.answer}</p></>
      : result.status === 'pending' ? '답변 대기 중'
      : result.status === 'unconfirmed' ? '이 질문의 답변을 확인하지 못했습니다.'
      : invalidAttachment ? '질문 미전송 · 추가한 셀과 결과 버전을 확인할 수 없습니다.'
      : available ? '질문 미전송' : '질문 미전송 · 전송 기능 미연결'}</div>
  </form>;
}

function ModelPicker({ modelId, setModelId, models, provider, sessionId, sendQuestion, attachment, recordTurn }) {
  const selectedModel = models.find(model => model.id === modelId);
  const current = selectedModel?.id ?? '';

  return <><label>대화 모델 <select value={current}
    onChange={event => setModelId(listedModelId(models, event.target.value))}>
    <option value="">모델 선택</option>
    {models.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
  </select></label>
    {selectedModel && <FirstQuestion key={current} providerId={provider.id} providerName={provider.name} providerMark={provider.mark} sessionId={sessionId}
      modelId={current} modelName={selectedModel.displayName} sendQuestion={sendQuestion} attachment={attachment} recordTurn={recordTurn}/>}</>;
}

function AnswerReviewDraft({ turn, provider, model, sessionId, recordReview }) {
  const [open, setOpen] = useState(false);
  const [reviewQuestion, setReviewQuestion] = useState('이 답변의 수치와 해석을 아래 실행 당시의 셀 결과와 대조해 주세요.');
  const [confirmed, setConfirmed] = useState(null);
  const [notice, setNotice] = useState('');
  const attempt = useRef(null);
  const {receiptId, attachment} = turn.reviewSource;

  function clearConfirmation() {
    attempt.current = null;
    setConfirmed(null);
    setNotice('');
  }

  async function submitReview() {
    if (!confirmed || attempt.current) return;
    attempt.current = confirmed.reviewId;
    setNotice('로컬 서버 접수 확인 중');
    let message = '검토 질문 발신 여부 미확인';
    try {
      const response = await fetch('/api/analyses/' + encodeURIComponent(attachment.analysisId) + '/result-review-intent', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(confirmed),
      });
      const result = await response.json();
      const reasons = {source_unverified:'서버에서 원 답변과 당시 첨부를 확인할 수 없습니다.',
        recipient_unapproved:'서버가 승인한 검토 수신자와 일치하지 않습니다.',
        duplicate_intent:'이미 접수한 검토 요청입니다.', review_limit:'이 원 답변의 요청 한도에 도달했습니다.',
        provider_unconfigured:'공급자가 연결되지 않았습니다.', review_delivery_unconfigured:'검토 질문 발신 기능이 연결되지 않았습니다.'};
      if (result.status === 'unsent') message = '미발신 · ' + (reasons[result.reason] ?? '로컬 서버에서 요청을 처리하지 못했습니다.');
      const key = {reviewId:confirmed.reviewId, sourceQuestionId:turn.questionId, sourceReceiptId:receiptId,
        analysisId:attachment.analysisId, cellId:attachment.cellId, sourceId:attachment.sourceId,
        executionId:attachment.executionId, inputVersion:attachment.inputVersion, codeVersion:attachment.codeVersion,
        kind:attachment.kind, providerId:confirmed.providerId, modelId:confirmed.modelId, sessionId:confirmed.sessionId};
      if (response.ok && ['sent', 'answered'].includes(result.status) && matchesResultQuestion(key, result) &&
          typeof result.receiptId === 'string' && result.receiptId.trim() && result.receiptId !== receiptId) {
        const answer = result.status === 'answered' && typeof result.answer === 'string' && result.answer.trim()
          ? result.answer : null;
        recordReview(turn, {reviewId:confirmed.reviewId, question:confirmed.question,
          providerId:confirmed.providerId, providerName:provider.name, modelName:model.displayName, modelId:confirmed.modelId, answer,
          isolated:result.reviewSource === 'isolated-adapter'});
        message = (result.reviewSource === 'isolated-adapter' ? '격리 시험 · ' : '') +
          (answer ? '검토 답변 수신' : '검토 질문 발신 확인 · 대응 답변 미수신');
      }
    } catch { /* No verified dispatch or reply. */ }
    if (attempt.current === confirmed.reviewId) setNotice(message);
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)}>
    {model.displayName}에게 검토 초안 만들기</button>;

  return <section aria-label="모델 답변 검토 초안">
    <h4>검토 초안</h4>
    <p>검토 모델 {provider.name} · {model.displayName} ({model.id}) · 세션 {sessionId}</p>
    <p>원 질문 ID {turn.questionId} · 원 답변 모델 {turn.providerName} · {turn.modelName} ({turn.modelId})
      · 세션 {turn.sessionId} · 발신 영수증 {receiptId}</p>
    <p style={{whiteSpace:'pre-wrap'}}>원 질문 · {turn.question}</p>
    <p style={{whiteSpace:'pre-wrap'}}>원 답변 · {turn.answer}</p>
    <label>검토 질문 <textarea value={reviewQuestion} onChange={event => {
      setReviewQuestion(event.target.value);
      clearConfirmation();
    }}/></label>
    <p>분석 {attachment.analysisId} · 셀 {attachment.cellId} · 실행 {attachment.executionId}
      · 입력판 {attachment.inputVersion} · 코드 판본 {attachment.codeVersion}</p>
    {attachment.kind === 'sql'
      ? <ExecutionTable caption={attachment.resultKind === 'saved-csv-aggregate' ? '원 질문에 첨부한 저장 SQL 집계' : '원 질문에 첨부한 SQL 그룹 집계'} columns={attachment.columns} rows={attachment.rows}/>
      : <p>Python 숫자 요약 · {attachment.columnIndex + 1}번 열 ({attachment.columnName})
        · 숫자 개수 {attachment.count} · 합계 {attachment.sum ?? '—'}</p>}
    <button type="button" disabled={Boolean(confirmed) || !reviewQuestion.trim()} onClick={() => setConfirmed({
      reviewId:crypto.randomUUID(), question:reviewQuestion, sourceQuestionId:turn.questionId,
      receiptId, executionId:attachment.executionId, providerId:provider.id, modelId:model.id, sessionId,
    })}>
      검토 질문·원자료·수신자 확인</button>
    {confirmed && <button type="button" disabled={Boolean(attempt.current)} onClick={submitReview}>검토 질문 보내기</button>}
    <p role="status">{notice || (confirmed ? '검토 내용 확인 완료 · 미발신' : '검토 내용 확인 전 · 미발신')}</p>
    <button type="button" onClick={() => {
      clearConfirmation();
      setOpen(false);
    }}>검토 초안 닫기</button>
  </section>;
}

function Conversation({ onCompareReview, children, modelId, setModelId, provider, models, sessionId, sendQuestion, attachment, synthetic }) {
  const [turns, setTurns] = useState([]);

  const reviewModel = models?.find(model => model.id === modelId);

  function recordReview(original, review) {
    setTurns(previous => previous.map(turn => {
      if (turn.questionId !== original.questionId || turn.reviewSource !== original.reviewSource ||
          turn.reviews?.some(item => item.reviewId === review.reviewId)) return turn;
      return {...turn, reviews:[...(turn.reviews ?? []), review]};
    }));
  }

  function recordTurn(turn) {
    setTurns(previous => previous.some(item => item.questionId === turn.questionId)
      ? previous.map(item => item.questionId === turn.questionId ? turn : item)
      : [...previous, turn]);
  }

  return <>
    {provider && models?.length > 0 && <ModelPicker modelId={modelId} setModelId={setModelId} key={provider.id} models={models}
      provider={provider} sessionId={sessionId} sendQuestion={sendQuestion}
      attachment={attachment} recordTurn={recordTurn}/>}
    {children?.(recordTurn)}
    {turns.length > 0 && <section aria-label="발화 기록">
      <h3>발화 기록</h3>
      {turns.map(turn => <article key={turn.questionId}>
        <strong><ProviderMark id={turn.providerId}/>{turn.providerName} · {turn.modelName}{turn.notice ? ' 질문' : '에 보낸 질문'}</strong>
        {synthetic && <small> · 합성 세션</small>}
        <p style={{ whiteSpace: 'pre-wrap' }}>{turn.question}</p>
        {turn.cell && <small>첨부 셀 {turn.cell.cellId} · 코드 {turn.cell.codeVersion} · 결과 {turn.cell.resultVersion}</small>}
        {turn.notice && <p role="status">{turn.notice}</p>}
        <div role={turn.notice ? undefined : 'status'}>{turn.status === 'answered'
          ? <><strong><ProviderMark id={turn.providerId}/>{turn.providerName} · {turn.modelName} 답변</strong>
            <p style={{ whiteSpace: 'pre-wrap' }}>{turn.answer}</p></>
          : !turn.notice && (turn.status === 'pending' ? '답변 대기 중' : '이 질문의 답변을 확인하지 못했습니다.')}</div>
        {turn.reviews?.map(review => <section key={review.reviewId} aria-label="모델 검토">
          <strong><ProviderMark id={review.providerId}/>{review.providerName} · {review.modelName} ({review.modelId}) 검토</strong>
          {review.isolated && <p>격리 시험 · 검토 전달</p>}
          <p style={{whiteSpace:'pre-wrap'}}>검토 질문 · {review.question}</p>
          {review.answer ? <p style={{whiteSpace:'pre-wrap'}}>검토 답변 · {review.answer}</p>
            : <p>검토 질문 발신 확인 · 대응 답변 미수신</p>}
          {review.answer && onCompareReview && <button type="button" onClick={() =>
            onCompareReview({review, attachment:turn.reviewSource.attachment})}>원 셀에서 검토 대조</button>}
        </section>)}
        {turn.status === 'answered' && turn.reviewSource && provider && reviewModel && sessionId &&
          (turn.providerId !== provider.id || turn.modelId !== reviewModel.id) &&
          <AnswerReviewDraft key={JSON.stringify([provider.id, reviewModel.id, sessionId])}
            turn={turn} provider={provider} model={reviewModel} sessionId={sessionId} recordReview={recordReview}/>}
      </article>)}
    </section>}
  </>;
}

export default function ChatProvider({ onCompareReview, authentication, catalog, sendQuestion, attachment, children }) {
  const [selectedId, setSelectedId] = useState('');
  const [request, setRequest] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const provider = chatProviders.find(item => item.id === selectedId);
  const activeClick = useRef(null);
  const checks = useRef(null);
  checks.current ??= latestOnly();
  const { authenticated, models } = providerModelOptions(selectedId, authentication, catalog);
  const sessionId = authenticated ? authentication.sessionId : null;
  const scope = JSON.stringify([selectedId, sessionId, authentication?.source]);
  const [selection, setSelection] = useState({scope, id:''});
  const modelId = selection.scope === scope ? listedModelId(models, selection.id) : '';
  if (selection.scope !== scope || selection.id !== modelId) setSelection({scope, id:modelId});
  const selectedModel = models?.find(model => model.id === modelId);
  const sessionLabel = authentication?.source === 'synthetic'
    ? '합성 세션 · 시험 모델 · 실계정 인증 미검증'
    : '계정 인증 확인';

  async function connect() {
    if (!provider || activeClick.current || !canRequestCodexStart(request?.status)) return;
    if (provider.id !== 'codex') {
      setRequest(requestAccountConnection(provider.id));
      return;
    }
    const click = Symbol();
    const previous = request;
    checks.current.retire();
    activeClick.current = click;
    setAttempt(null);
    setRequest({ status: 'pending' });
    const decision = await requestCodexStart();
    if (activeClick.current === click) {
      activeClick.current = null;
      setRequest(nextCodexRequest(previous, decision));
    }
  }

  async function checkAttempt() {
    const turn = checks.current.begin();
    setAttempt({ status: 'checking' });
    const result = await requestCodexStatus();
    if (!checks.current.isCurrent(turn)) return;
    setAttempt(result);
    setRequest(current => applyAttemptStatus(current, result));
  }

  return <div role="group" aria-labelledby="chat-provider-heading">
    <h2 id="chat-provider-heading">대화 AI 연결</h2>
    <label>대화 공급자 <select size={4} value={selectedId} onChange={event => {
      activeClick.current = null;
      checks.current.retire();
      setRequest(null);
      setAttempt(null);
      setSelectedId(event.target.value);
    }}>
      <option value="">공급자 선택</option>
      {chatProviders.map(item => <option key={item.id} value={item.id} aria-label={item.name}>{item.name}</option>)}
    </select></label>
    <div role="status">{provider && <>
      <p><ProviderMark id={provider.id}/>{provider.name}</p>
      <p>새 로그인 요청 · {request?.status === 'blocked'
        ? '분석 앱이 요청을 확인했습니다. 계정 연결을 시작할 수 없습니다. ' + request.reason
        : request?.status === 'unavailable' ? '계정 연결 요청의 처리 결과를 확인하지 못했습니다.'
        : request?.status === 'pending' ? '로컬 서버에서 계정 연결 요청을 확인하고 있습니다.'
        : request?.status === 'awaitingUser' ? <>공식 확인 페이지 <code>{request.verificationUrl}</code>에서 코드 <code>{request.userCode}</code>를 직접 입력해 승인해 주세요. 승인 전까지 계정 인증은 미확인입니다.</>
        : request?.status === 'postLoginCheckRequired' ? '공식 로그인 완료 알림을 받았습니다. 사후 보호 검사 전이라 계정 인증은 미확인입니다.'
        : request?.status === 'busy' ? '다른 계정 연결 요청이 진행 중입니다.'
        : request?.status ? '계정 연결이 완료되지 않았습니다. 다시 요청해 주세요.'
        : provider.reason}</p>
      <p>기존 세션 인증 상태 · {authenticated ? sessionLabel : '계정 인증 미확인'}
        {!models ? ' · 모델 목록 미확인 · 질문 미전송'
          : !models.length && ' · 선택 가능한 모델 없음 · 질문 미전송'}</p>
    </>}{!provider && '공급자 선택 전 · 질문 미전송'}</div>
    <Conversation onCompareReview={onCompareReview} modelId={modelId} setModelId={id => setSelection({scope, id})} key={JSON.stringify([authentication?.providerId, authentication?.sessionId, authentication?.status, authentication?.source])}
      provider={provider} models={models} sessionId={authentication?.sessionId} sendQuestion={sendQuestion}
      attachment={attachment} synthetic={authentication?.source === 'synthetic'}>
      {recordTurn => children?.({provider, model:selectedModel, sessionId, recordTurn, synthetic:authenticated && authentication.source === 'synthetic'})}
    </Conversation>
    {provider && <button type="button" disabled={!canRequestCodexStart(request?.status)} onClick={connect}>계정 연결 요청</button>}
    {provider?.id === 'codex' && ['awaitingUser', 'busy', 'postLoginCheckRequired'].includes(request?.status) && <>
      <button type="button" disabled={attempt?.status === 'checking'} onClick={checkAttempt}>로그인 진행 상태 확인</button>
      {attempt && <p role="status">로그인 진행 상태 · {attempt.status === 'checking' ? '확인 중'
        : attempt.status === 'unavailable' ? '조회하지 못함 · 다시 확인해 주세요'
        : ATTEMPT_LABELS[attempt.status] ?? ATTEMPT_LABELS.unknown} · 계정 인증 미확인</p>}
    </>}
  </div>;
}
