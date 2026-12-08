'use client';

import {createContext, useContext, useEffect, useState} from 'react';
import {formatCompact, formatNumber, formatSpec, setNumberPrefs} from '../lib/number-format.mjs';

// Loads the number display settings once and redraws the caller when they change in Settings.
let loaded = null;
// The chosen colour set is an attribute on <html>; styles.css maps it to --series-N.
const paint = settings => { if (settings?.chartPalette) document.documentElement.dataset.chartPalette = settings.chartPalette; };
export function useNumberPrefs() {
  const [,redraw] = useState(0);
  useEffect(()=>{
    loaded ??= fetch('/api/settings',{cache:'no-store'}).then(r=>r.ok ? r.json() : null).then(r=>{ setNumberPrefs(r?.settings); paint(r?.settings); }).catch(()=>{});
    loaded.then(()=>redraw(n=>n+1));
    const changed = e => { setNumberPrefs(e.detail); paint(e.detail); redraw(n=>n+1); };
    window.addEventListener('madbi:settings', changed); return ()=>window.removeEventListener('madbi:settings', changed);
  },[]);
}

// A chart's own column formats ({column: spec}, from the cell's table tools).
export const ColumnFormats = createContext(null);
export const formatsOf = view => view?.numbers?.length ? Object.fromEntries(view.numbers.map(n=>[n.column, n])) : null;
// label: text drawn on the chart. full: tooltips and legends.
export function useLabels() {
  const formats = useContext(ColumnFormats);
  return {label:(v, column)=>formats?.[column] ? formatSpec(v, formats[column]) : formatCompact(v),
    full:(v, column)=>formats?.[column] ? formatSpec(v, formats[column]) : formatNumber(v)};
}
