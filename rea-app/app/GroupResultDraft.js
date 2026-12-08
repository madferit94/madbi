'use client';

import { resultQuestionKey, matchesResultQuestion } from '../lib/result-question-correlation.mjs';
import { confirmedResultQuestion } from '../lib/confirmed-result-question.mjs';
import { ExecutionTable } from './CollaborationResult';
import { useCallback, useRef, useState } from 'react';

// Each mounted SQL output owns its registration until that exact output disappears.
export function useGroupResults() {
  const [results, setResults] = useState([]);
  const register = useCallback(result => {
    setResults(current => [...current.filter(item => item.analysisId !== result.analysisId || item.cellId !== result.cellId), result]);
    return () => setResults(current => current.filter(item => item !== result));
  }, []);
  return { results, register };
}

function ResultScope({ result }) {
  return <p style={{overflowWrap:'anywhere'}}>
    실행 ID {result.executionId} · 셀 ID {result.cellId} · 입력판 {result.inputVersion}<br/>
    {result.resultKind === 'saved-csv-aggregate'
      ? <>저장 SQL · {result.columns[0]} · 결과 {result.value} · 공유 1열 1행<br/>
        원본 {result.sourceId} · 저장 코드판 {result.codeVersion}</>
      : result.resultKind === 'trusted-python-column-summary'
      ? <>Python 숫자 요약 · 원본 {result.columnIndex + 1}번 열 ({result.columnName}) · 코드 판본 {result.codeVersion}<br/>
        합계 {result.sum ?? '—'} · 단위 {result.unit ?? '미지정'}
        {Object.hasOwn(result, 'count') && <> · 숫자 개수 {result.count}</>} · 공유 결과 1행</>
      : <>SQL 그룹 집계 · 공유 열 1–{result.columns.length} ({result.columns.join(', ')}) ·
    공유 행 1–{result.rows.length}{result.truncated && ' (화면에 표시된 범위)'}</>}
  </p>;
}

function Review({recipient, question, result, kind}) {
  const [confirmed, setConfirmed] = useState(null);
  const attempted = useRef(false);
  const [notice, setNotice] = useState('');
  async function send() {
    if (!confirmed || attempted.current) return;
    attempted.current = true;
    const turn = {
      ...resultQuestionKey(confirmed), question:confirmed.question,
      providerName:recipient.provider.name, modelName:recipient.model.displayName, providerMark:recipient.provider.mark,
      cell:{cellId:result.cellId, codeVersion:result.codeVersion, resultVersion:result.executionId},
    };
    function update(status, message, answer, reviewSource) {
      recipient.recordTurn({...turn, status, notice:message, answer, reviewSource});
      setNotice(message);
    }
    update('local_pending', '로컬 대기 · 발신 여부 확인 중');
    try {
      const response = await fetch('/api/analyses/'+encodeURIComponent(result.analysisId)+'/result-question-intent', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(confirmed),
      });
      const decision = await response.json();
      if (response.ok && ['sent','answered'].includes(decision.status) &&
          matchesResultQuestion(resultQuestionKey(confirmed), decision) && typeof decision.receiptId === 'string' && decision.receiptId.trim()) {
        const answered = decision.status === 'answered' && typeof decision.answer === 'string' && decision.answer.trim();
        update(answered ? 'answered' : 'sent', answered ? '발신 확인 · 답변 수신' : '발신 확인 · 대응 답변 미수신',
          answered ? decision.answer : undefined,
          answered ? {receiptId:decision.receiptId, attachment:confirmed.attachment} : undefined);
        return;
      }
      const reasons = {recipient_unapproved:'서버가 승인한 수신자와 일치하지 않습니다.', provider_unconfigured:'운영 공급자가 연결되지 않았습니다.',
        stale_attachment:'첨부가 최신 실행과 일치하지 않습니다. 다시 계산하고 확인해 주세요.',
        duplicate_intent:'이미 처리한 보내기 요청입니다.'};
      if (decision.status === 'unsent') {
        update('unsent', '미발신 · '+(reasons[decision.reason] ?? '서버에서 요청을 처리하지 못했습니다.'));
      } else {
        update('unconfirmed', '발신 여부를 확인할 수 없습니다.');
      }
    } catch { update('unconfirmed', '발신 여부를 확인할 수 없습니다.'); }
  }
  const localOnly = kind === 'python' && !Object.hasOwn(result, 'count');
  const ready = Boolean(recipient.provider && recipient.model && recipient.sessionId);
  return <section aria-label="전송 전 확인">
    <h4>전송 전 확인</h4>
    <p>공급자 {recipient.provider?.name ?? '미선택'} · 모델 {recipient.model?.displayName ?? '미선택'}
      {recipient.model && ' (' + recipient.model.id + ')'} · 세션 {recipient.sessionId ?? '미확인'}
      {recipient.synthetic && ' (합성 세션)'}</p>
    <p style={{whiteSpace:'pre-wrap'}}>질문 · {question}</p>
    <ResultScope result={result}/>
    {result.resultKind === 'trusted-python-column-summary'
      ? <dl aria-label="첨부할 Python 요약">
        {Object.hasOwn(result, 'count') && <><dt>숫자 개수</dt><dd>{result.count}</dd></>}
        <dt>합계</dt><dd>{result.sum ?? '—'}</dd>
        <dt>합계 단위</dt><dd>{result.unit ?? '미지정'}</dd></dl>
      : <ExecutionTable columns={result.columns} rows={result.rows} caption="첨부할 결과"/>}
    {localOnly ? <p role="status">합계 단독 결과는 이 화면에만 첨부됩니다 · 미발신</p> : <>
    <button type="button" disabled={!ready || Boolean(confirmed)} onClick={() =>
      setConfirmed(confirmedResultQuestion({kind, result, recipient, question, questionId:crypto.randomUUID()}))}>이 내용 확인</button>
    {confirmed && <button type="button" disabled={attempted.current} onClick={send}>보내기</button>}
    <p role="status">{notice || (confirmed ? '사용자 확인 완료 · 미발신' : ready ? '사용자 확인 전 · 미발신' : '수신자 선택 또는 세션 확인 필요 · 미발신')}</p>
    </>}
  </section>;
}

export default function GroupResultDraft({ results, recipient, pythonResult }) {
  const [question, setQuestion] = useState('');
  const [choice, setChoice] = useState('');
  const [attached, setAttached] = useState(null);
  const selected = results.find(item => item.executionId === choice);
  const live = attached?.kind === 'python'
    ? (pythonResult?.executionId === attached.id ? pythonResult : null)
    : results.find(item => item.executionId === attached?.id);
  if (attached?.id && !live) setAttached({expired:true});
  return <section aria-label="분석 결과 대화 초안">
    <h3>분석 결과 대화 초안</h3>
    <label>질문 초안 <textarea value={question} onChange={e => setQuestion(e.target.value)} placeholder="결과에 관해 묻고 싶은 내용"/></label>
    <label>첨부할 SQL {results.some(item => item.resultKind === 'saved-csv-aggregate') ? '집계' : '그룹 집계'} <select value={selected?.executionId ?? ''} onChange={e => setChoice(e.target.value)}>
      <option value="">결과 선택</option>
      {results.map(result => <option key={result.executionId} value={result.executionId}>
        {result.columns.join(' / ')} · 셀 {result.cellId} · 실행 {result.executionId}
      </option>)}
    </select></label>
    {selected && selected !== live && <ResultScope result={selected}/>}
    <button type="button" disabled={!selected || selected === live} onClick={() => {
      if (selected) setAttached({kind:'sql', id:selected.executionId});
    }}>초안에 결과 첨부</button>
    {pythonResult && <div>
      {live !== pythonResult && <ResultScope result={pythonResult}/>}
      <button type="button" disabled={live === pythonResult}
        onClick={() => setAttached({kind:'python', id:pythonResult.executionId})}>선택한 Python 요약 첨부</button>
    </div>}
    {live && <div aria-label="첨부된 실행 결과" role="group" data-execution-id={live.executionId}>
      <strong>첨부됨</strong><ResultScope result={live}/>
      <button type="button" onClick={() => setAttached(null)}>첨부 해제</button>
    </div>}
    {live && question.trim() && <Review
      key={JSON.stringify([recipient.provider?.id, recipient.model?.id, recipient.model?.displayName,
        recipient.sessionId, recipient.synthetic, attached.kind, live.executionId, question])}
      kind={attached.kind} recipient={recipient} question={question} result={live}/>}
    {attached && !live && <p role="status">이전 결과가 변경되어 첨부가 해제됐습니다.</p>}
    <small>이 초안은 현재 화면에서만 유지됩니다.</small>
  </section>;
}
