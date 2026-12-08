'use client';

import {useState} from 'react';
import {trialQuestions,trialRecipient,trialVersion} from '../lib/codex-fixed-trial.mjs';

export default function CodexFixedTrial() {
  const [consent,setConsent]=useState(false);
  const [status,setStatus]=useState('idle');
  const [answers,setAnswers]=useState([]);

  async function run() {
    if (!consent || status!=='idle') return;
    setStatus('running');
    setConsent(false);
    try {
      const response=await fetch('/api/providers/codex/chat/fixed-trial',{
        method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({version:trialVersion,consent:true}),
      });
      const data=await response.json();
      if (response.ok && data.status==='completed' && Array.isArray(data.answers) &&
          data.answers.length===2 && data.answers.every(answer=>typeof answer==='string' && answer.trim())) {
        setAnswers(data.answers);
        setStatus('completed');
      } else setStatus(response.status===423?'blocked':'unconfirmed');
    } catch {
      setStatus('unconfirmed');
    }
  }

  return <details>
    <summary>Codex 합성 예제 검수</summary>
    <p>수신처: {trialRecipient}. 아래 두 질문만 같은 대화로 보냅니다.</p>
    <ol>{trialQuestions.map(question=><li key={question}>{question}</li>)}</ol>
    <p>개인 파일, 실제 셀, 작성 중인 질문은 이 검수에 포함되지 않습니다.</p>
    <p>읽기 전용과 셸·웹 검색 비활성을 확인합니다. 모든 도구 실행과 예상 밖 송신이 차단된다고 보장할 수 없습니다.</p>
    <label><input type="checkbox" checked={consent} disabled={status!=='idle'}
      onChange={event=>setConsent(event.target.checked)}/> 이 합성 예제의 두 질문을 이 수신처에 보내는 데 동의합니다.</label>{' '}
    <button type="button" disabled={!consent || status!=='idle'} onClick={run}>동의하고 두 질문 보내기</button>
    {status==='running' && <p role="status">합성 예제 답변을 기다리고 있습니다.</p>}
    {status==='blocked' && <p role="status">앱 전용 로그인 또는 검수 조건을 확인하지 못했습니다. 일부 단계에서 중단됐을 수 있습니다.</p>}
    {status==='unconfirmed' && <p role="status">검수가 중단됐습니다. 일부 질문의 전송 여부는 미확인입니다.</p>}
    {status==='completed' && <ol aria-label="합성 예제 답변">{answers.map((answer,i)=><li key={i}>{answer}</li>)}</ol>}
  </details>;
}
