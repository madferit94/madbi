'use client';

import { useRef, useState } from 'react';
import { listReturnUrl, requestListFocus } from './listReturnFocus';
import { useRouter } from 'next/navigation';

export default function ReturnToAnalyses({ notebook }) {
  const router = useRouter();
  const dialog = useRef(null);
  const trigger = useRef(null);
  const keepEditing = useRef(null);
  const [notice, setNotice] = useState('');

  function leave(discard) {
    // The mounted editors publish flags only. Never inspect their field values.
    if (notebook.current.querySelector('[data-return-pending]')) {
      setNotice('저장이 끝난 뒤 목록 복귀를 다시 선택해 주세요.');
      return;
    }
    setNotice('');
    if (!discard && notebook.current.querySelector('[data-return-dirty]')) {
      dialog.current.showModal();
      keepEditing.current.focus();
      return;
    }
    if (dialog.current.open) dialog.current.close();
    requestListFocus();
    router.push(listReturnUrl, { scroll: false });
  }

  return <>
    <button type="button" ref={trigger} onClick={() => leave(false)}>저장된 분석 목록으로</button>
    <span role="status">{notice}</span>
    <dialog ref={dialog} aria-labelledby="discard-heading" aria-describedby="discard-message"
      onClose={() => trigger.current?.focus()}>
      <h2 id="discard-heading">저장하지 않은 입력이 있습니다</h2>
      <p id="discard-message">이 화면을 떠나면 저장하지 않은 입력이 사라집니다.</p>
      <button type="button" ref={keepEditing} onClick={() => dialog.current.close()}>계속 편집</button>
      <button type="button" onClick={() => leave(true)}>저장하지 않고 이동</button>
    </dialog>
  </>;
}
