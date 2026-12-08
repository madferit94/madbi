'use client';

import {createContext, useContext, useRef} from 'react';

// Plain unsent text stays in this window. Result choices, approvals and sessions stay with their owners.
const WindowDrafts = createContext(null);
export function WindowDraftProvider({children}) {
  const state = useRef({provider:'codex', text:new Map(), loginStatus:{current:null}});
  return <WindowDrafts.Provider value={state.current}>{children}</WindowDrafts.Provider>;
}
export function useWindowDrafts() {
  return useContext(WindowDrafts);
}
