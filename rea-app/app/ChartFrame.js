'use client';

import {formatAxis, formatWith} from '../lib/number-format.mjs';
import {useEffect, useRef, useState} from 'react';

// Small SVG charts drawn from an executed result (no chart library).
// Colours come from the theme so both light and dark stay legible.
export const W = 720, H = 300, L = 56, R = 16, T = 18, B = 46;
// The lead series carries the accent; the rest are quieter tones that still read apart.
export const PALETTE = Array.from({length:8}, (_, i) => `var(--series-${i + 1})`);
// A chart's own colour for a series or item name, else the colour set's.
export const painter = chart => (name, i) => chart?.colors?.[name] ?? PALETTE[i % PALETTE.length];

export function niceTicks(min, max, count = 5, minStep = 0) {
  if (min === max) { min -= 1; max += 1; }
  const step0 = Math.max(minStep, (max - min) / count);
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) ?? step0;
  const start = Math.floor(min / step) * step, end = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}
// Axis ticks (the shortening style comes from Settings). Values drawn on marks use useLabels().
export const fmt = formatAxis;
// An axis label keeps as much text as fits the space it has (few wide categories show their whole name); dates read MM/DD.
const textWidth = (s, size) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 1 : .62) * size, 0);
const short = (v, room = 0, size = 12) => { const s = String(v ?? '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(5, 10).replace('-', '/');
  if (s.length <= 10 || textWidth(s, size) <= room) return s;
  let out = [...s]; while (out.length > 9 && textWidth(out.join('') + '…', size) > Math.max(room, textWidth(s.slice(0, 9) + '…', size))) out.pop();
  return out.join('') + '…'; };
// Hourly (or finer) labels: a shown label on the same day as the shown label before it reads HH:MM instead of repeating MM/DD.
const CLOCK = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/;
const clockLabels = (labels, every) => { let day = null;
  return labels.map((label, i) => { if (i % every) return null;
    const m = CLOCK.exec(String(label ?? '')), time = m && m[1] === day && m[2] !== '00:00' ? m[2] : null;
    day = m?.[1] ?? null; return time; }); };

// xTicks: [[position, value], …] for a number x axis (a scatter plot), drawn under the plot instead of category labels.
export function Frame({ticks, y, children, labels, x, caption, right, onMove, onLeave, left = L, formatTick = fmt, interactive = false, xTicks = null}) {
  // The drawing scales with its box, and so would its text: in a narrow column axis text is drawn larger (and sparser)
  // so that it still reads at about 12px on screen.
  const box = useRef(null); const [grow, setGrow] = useState(1);
  useEffect(()=>{ const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(([entry])=>{ const w = entry.contentRect.width; if (w > 0) setGrow(Math.min(1.7, Math.max(1, W / w))); });
    watch.observe(el); return ()=>watch.disconnect(); },[]);
  const size = Math.round(12 * grow * 10) / 10;
  // Up to 12 short labels (months, weekdays, …) all show when they fit side by side; longer lists keep every n-th label as before.
  const fitAll = labels.length <= 12 && labels.length * (Math.max(0, ...labels.map(label => textWidth(short(label, 0, size), size))) + 12 * grow) <= W - left - R;
  const every = fitAll ? 1 : Math.max(1, Math.ceil(labels.length / Math.max(3, Math.round(8 / grow))));
  const rows = grow > 1.25 ? ticks.filter((_, i)=>i % 2 === 0 || ticks.length <= 4) : ticks;
  const times = clockLabels(labels, every);
  return <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="analysis-chart" role={interactive ? "group" : "img"} aria-label={caption} onMouseMove={onMove} onMouseLeave={onLeave}>
    {ticks.map(t => <g key={t}><line x1={left} x2={W - R} y1={y(t)} y2={y(t)} style={{stroke:'var(--chart-grid)'}}/>
      {rows.includes(t) && <text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize={size}>{formatTick(t)}</text>}</g>)}
    {right && right.ticks.map(t => <text key={'r' + t} x={W - 2} y={right.y(t) + 4} textAnchor="end" fontSize="11" style={{fill: PALETTE[3]}}>{fmt(t)}</text>)}
    {children}
    {labels.map((label, i) => i % every === 0 && <text key={i} className="axis-x" x={x(i)} y={H - B + 20} textAnchor="middle" fontSize={size}>{times[i] ?? short(label, (W - left - R) / Math.max(1, labels.length) * every - 8, size)}</text>)}
    {xTicks?.map(([at, v], i) => (grow <= 1.25 || i % 2 === 0 || xTicks.length <= 4) && <text key={'xt' + i} className="axis-x" x={at} y={H - B + 20} textAnchor="middle" fontSize={size}>{fmt(v)}</text>)}
  </svg>;
}

// Values glide from what was drawn to the new numbers (a first draw rises from the
// baseline, a recompute moves from the old values), about 0.45 s. Call tweenStep
// during render with the target matrix; it returns the matrix to draw right now.
const calm = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export function useTween() {
  const [, setTick] = useState(0);
  const state = useRef({key: '', from: null, to: null, start: 0, raf: 0, shown: null, dead: false});
  useEffect(() => { const st = state.current; st.dead = false; return () => { st.dead = true; cancelAnimationFrame(st.raf); }; }, []);
  return target => {
    const st = state.current, key = JSON.stringify(target), now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (key !== st.key) {
      const same = st.shown && st.shown.length === target.length && st.shown.every((r, i) => r.length === target[i].length);
      st.from = same ? st.shown : target.map(r => r.map(() => 0));
      st.to = target; st.key = key; st.start = now;
      if (calm() || typeof requestAnimationFrame === 'undefined') st.from = target;
      else { cancelAnimationFrame(st.raf);
        const loop = () => { if (st.dead) return; setTick(t => t + 1); if (performance.now() - st.start < 450) st.raf = requestAnimationFrame(loop); };
        st.raf = requestAnimationFrame(loop); }
    }
    const t = Math.min(1, (now - st.start) / 450), e = 1 - (1 - t) ** 3;   // ease-out
    st.shown = st.to.map((r, i) => r.map((v, j) => { const a = st.from[i]?.[j];
      return t >= 1 || !Number.isFinite(v) || !Number.isFinite(a) ? v : a + (v - a) * e; }));
    return st.shown;
  };
}

// Pointer over a chart whose points are evenly spaced: the index of the nearest point.
export function usePoint(count, step, offset = 0, left = L) {
  const [hover,setHover] = useState(null);
  const focused = useRef(null);
  const focus = i => { focused.current=i; setHover(i); };
  const move = event => { const box = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * W;
    setHover(px < left - 6 || px > W - R + 6 ? null : Math.min(count - 1, Math.max(0, Math.round((px - left) / step - offset)))); };
  return [hover !== null && hover < count ? hover : null, move, () => setHover(focused.current), setHover, focus];
}
export const num = v => Number.isFinite(v) ? formatWith(v, {maximumFractionDigits: 1}) : '—';
export function Tip({x, top, title, children, height = H, elementRef}) {
  return <div ref={elementRef} className={'chart-tip' + (x > W * .62 ? ' is-left' : '')} role="status" style={{left: (x / W * 100) + '%', top: (Math.max(T, Math.min(top, height - B)) / height * 100) + '%'}}>
    <b>{title}</b>{children}</div>;
}
export const Guide = ({x}) => <line x1={x} x2={x} y1={T} y2={H - B} strokeWidth="1" strokeDasharray="3 3" style={{stroke: 'var(--muted)'}} pointerEvents="none"/>;

