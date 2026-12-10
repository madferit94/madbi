'use client';

import {useEffect, useState} from 'react';

const changeEvent = 'madbi:analyses-changed';
let channel;
function listChannel() {
  if (!channel && typeof BroadcastChannel === 'function') channel = new BroadcastChannel(changeEvent);
  return channel;
}

export function notifyAnalysisLists() {
  window.dispatchEvent(new Event(changeEvent));
  listChannel()?.postMessage(null);
}

export function useAnalysisList(url, pollRunning = false) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let controller, timer, running = false;
    async function load() {
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      const {signal} = controller;
      try {
        const response = await fetch(url, {cache:'no-store', signal});
        const data = await response.json();
        if (!response.ok || !Array.isArray(data)) throw new Error(data?.error);
        if (signal.aborted) return;
        setItems(data);
        setError('');
        running = pollRunning && data.some(item => item.running);
      } catch {
        if (signal.aborted) return;
        setError('분석 목록을 불러오지 못했습니다.');
      }
      if (running) timer = setTimeout(load, 3000);
    }
    const messages = listChannel();
    messages?.addEventListener('message', load);
    window.addEventListener(changeEvent, load);
    window.addEventListener('focus', load);
    load();
    return () => {
      controller?.abort();
      clearTimeout(timer);
      messages?.removeEventListener('message', load);
      window.removeEventListener(changeEvent, load);
      window.removeEventListener('focus', load);
    };
  }, [url, pollRunning]);
  return {items, error};
}
