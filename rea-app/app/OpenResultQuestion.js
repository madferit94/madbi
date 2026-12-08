'use client';

import {createContext, useContext} from 'react';

export const OpenResultQuestion = createContext(null);

export function AskAboutResult({result}) {
  const action = useContext(OpenResultQuestion);
  if (!action?.results.includes(result)) return null;
  return <button type="button" onClick={() => action.open(result)}>이 결과로 질문 작성</button>;
}
