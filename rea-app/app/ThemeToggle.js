'use client';

import {useEffect,useState} from 'react';

const order = ['system','light','dark'];
const label = {system:'시스템', light:'라이트', dark:'다크'};

function Icon({mode}) {
  if (mode==='dark') return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>;
  if (mode==='light') return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>;
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>;
}

// Cycles system → light → dark. The choice stays on this Mac only.
export default function ThemeToggle({className}) {
  const [mode,setMode] = useState('system');
  useEffect(()=>{
    try {
      const saved = localStorage.getItem('madbi-theme');
      if (saved==='light' || saved==='dark') setMode(saved);
    } catch {}
  },[]);
  function next() {
    const value = order[(order.indexOf(mode)+1) % order.length];
    setMode(value);
    try {
      if (value==='system') {localStorage.removeItem('madbi-theme'); delete document.documentElement.dataset.theme;}
      else {localStorage.setItem('madbi-theme',value); document.documentElement.dataset.theme = value;}
    } catch {
      if (value==='system') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = value;
    }
  }
  return <button type="button" className={className} onClick={next} title={'화면 테마: '+label[mode]+' (눌러서 변경)'}
    aria-label={'화면 테마 '+label[mode]+', 눌러서 변경'}><Icon mode={mode}/>{label[mode]}</button>;
}
