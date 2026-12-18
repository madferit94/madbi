'use client';

import {useEffect, useRef, useState} from 'react';

// ‘그림으로 저장’: the chart as it looks on screen, with its title and legend, as a 1600 px wide PNG in Downloads.
const KEEP = ['fill','stroke','stroke-width','stroke-dasharray','stroke-linejoin','opacity','fill-opacity','font-size','font-family','font-weight','text-anchor','paint-order','stroke-linecap','stroke-opacity','dominant-baseline','display','visibility'];
const loaded = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
function wrap(ctx, text, width) {
  const lines = []; let line = '';
  for (const word of text.split(/(?<=\s)/)) { if (line && ctx.measureText(line + word).width > width) { lines.push(line.trim()); line = word; } else line += word; }
  return [...lines, line.trim()].filter(Boolean);
}
export async function chartPng(card, title) {
  const live = card.querySelector('.chart-plot svg, .donut-svg, svg.analysis-chart');
  if (!live) throw Error('이 차트는 그림으로 저장할 수 없습니다.');
  const copy = live.cloneNode(true), from = [live, ...live.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
  // The picture stands alone: colours and fonts that come from the app's styles are written into it.
  from.forEach((el, i) => { const css = getComputedStyle(el); to[i].removeAttribute('class');
    to[i].setAttribute('style', KEEP.map(k => `${k}:${css.getPropertyValue(k)}`).join(';')); });
  const box = live.viewBox.baseVal, vw = box?.width || live.clientWidth, vh = box?.height || live.clientHeight;
  const W = 1600, P = 72, inner = W - P * 2, scale = Math.min(inner / vw, 2.6), w = vw * scale, h = vh * scale;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); copy.setAttribute('width', w); copy.setAttribute('height', h);
  const picture = await loaded('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
  const root = getComputedStyle(document.documentElement), colour = name => root.getPropertyValue(name).trim();
  const marks = [...card.querySelectorAll('figcaption > span, figcaption .legend-button, .donut-legend li')].filter(e => !e.querySelector('.legend-button')).map(e => {
    const i = e.querySelector('i'); if (!i) return null; const css = getComputedStyle(i), dash = i.classList.contains('dash');
    return {dash, colour: dash ? css.borderTopColor : css.backgroundColor, opacity: Number(css.opacity) || 1, text: e.innerText.replace(/\s+/g, ' ').trim()}; }).filter(m => m?.text);
  const note = card.querySelector('figcaption small')?.innerText.replace(/\s+/g, ' ').trim() ?? '';
  const font = (size, weight = 400) => `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  ctx.font = font(46, 700); const head = wrap(ctx, title, inner);
  ctx.font = font(26); const rows = [[]]; let x = 0;
  for (const m of marks) { const need = 34 + ctx.measureText(m.text).width + 36; if (x && x + need > inner) { rows.push([]); x = 0; } rows.at(-1).push({...m, x}); x += need; }
  const legendH = marks.length ? rows.length * 40 + 12 : 0, top = P + head.length * 60 + 20;
  canvas.width = W; canvas.height = Math.round(top + h + legendH + 46 + P * .7);
  ctx.fillStyle = colour('--surface') || '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic'; ctx.fillStyle = colour('--text') || '#111'; ctx.font = font(46, 700);
  head.forEach((line, i) => ctx.fillText(line, P, P + 40 + i * 60));
  ctx.drawImage(picture, P + (inner - w) / 2, top, w, h);
  ctx.font = font(26);
  rows.forEach((row, r) => row.forEach(m => { const y = top + h + 30 + r * 40; ctx.globalAlpha = m.opacity; ctx.fillStyle = m.colour;
    if (m.dash) { ctx.fillRect(P + m.x, y - 10, 10, 4); ctx.fillRect(P + m.x + 14, y - 10, 10, 4); } else ctx.fillRect(P + m.x, y - 18, 24, 18);
    ctx.globalAlpha = 1; ctx.fillStyle = colour('--text') || '#111'; ctx.fillText(m.text, P + m.x + 34, y); }));
  const base = canvas.height - P * .7; ctx.font = font(22); ctx.fillStyle = colour('--muted') || '#666';
  ctx.fillText(note, P, base, inner - 140); ctx.textAlign = 'right'; ctx.fillText('MadBI', W - P, base);
  return new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(Error('그림을 만들지 못했습니다.')), 'image/png'));
}
// Put inside a [data-chart-box] holding one chart. Hidden where the chart is not a drawing (heat map tables).
export default function SaveChart({title, className = 'small'}) {
  const me = useRef(null), [state,setState] = useState(''), [can,setCan] = useState(true);
  const card = () => me.current?.closest('[data-chart-box]')?.querySelector('.chart-card');
  useEffect(()=>{ setCan(Boolean(card()?.querySelector('.chart-plot svg, .donut-svg, svg.analysis-chart'))); });
  useEffect(()=>{ if (!state || state === 'busy') return; const t = setTimeout(()=>setState(''), 6000); return ()=>clearTimeout(t); },[state]);
  async function save() {
    setState('busy');
    try {
      const body = await chartPng(card(), title || 'MadBI 차트');
      const r = await fetch('/api/chart-image',{method:'POST',headers:{'Content-Type':'image/png','x-chart-title':encodeURIComponent(title || '')},body});
      const out = await r.json().catch(()=>({})); if (!r.ok) throw Error(out.error || '그림을 저장하지 못했습니다.');
      setState(`다운로드 폴더에 저장했어요 · ${out.name}`);
    } catch (e) { setState(e.message || '그림을 저장하지 못했습니다.'); }
  }
  return <span className="save-chart" ref={me} hidden={!can}><button type="button" className={className} disabled={state === 'busy'} onClick={save}
    title="이 차트를 제목과 함께 PNG 그림으로 다운로드 폴더에 저장합니다">{state === 'busy' ? '저장 중…' : '그림으로 저장'}</button>
    {state && state !== 'busy' && <small role="status">{state}</small>}</span>;
}
