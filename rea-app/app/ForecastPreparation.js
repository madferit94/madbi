'use client';

import { useId, useRef } from 'react';

import ForecastWindow from './ForecastWindow';

export default function ForecastPreparation({ name, sourceId, columns = [], disabled, request, evidence }) {
  const dialog = useRef(null);
  const titleId = useId();
  return <>
    <button type="button" aria-haspopup="dialog" disabled={disabled}
      onClick={() => dialog.current.showModal()}>{request ? '준비한 요청의 예측 결과 보기' : '예측 준비'}</button>
    <dialog style={{ width: 'min(600px, 94vw)', maxHeight: '88vh', borderRadius: 12, padding: 24 }} ref={dialog} aria-labelledby={titleId}>
      <h2 id={titleId}>예측 준비</h2>
      {name && <h3>{name}</h3>}
      {sourceId ? <p>원본 ID <code>{sourceId}</code></p> :
        <p>브라우저 내 준비 · 전문 요청 미발신 · 예측 미실행</p>}
      {columns.length > 0 && <><h4>열 목록</h4>
      <ol>{columns.map((column, index) => <li key={index}>{column}</li>)}</ol></>}
      <ForecastWindow request={request} evidence={evidence}/>
      <button type="button" onClick={() => dialog.current.close()}>닫기</button>
    </dialog>
  </>;
}
