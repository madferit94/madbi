'use client';

import {formatCompact} from '../lib/number-format.mjs';
import {ColumnFormats, useLabels} from './useNumberPrefs';
import {useEffect, useRef, useState} from 'react';
import {formatContribution} from '../lib/contribution-format.mjs';

import {W, H, L, R, T, B, PALETTE, painter, niceTicks, fmt, Frame, useTween, usePoint, num, Tip, Guide} from './ChartFrame';
import {ResultChartVariant} from './ResultChartVariants';
import {isExtendedChart, validExtendedChart} from '../lib/chart-config.mjs';

// (x, series, value) rows → one column per series value, x in first-seen order.
function pivot(result, chart) {
  const xi = result.columns.indexOf(chart.x), si = result.columns.indexOf(chart.series), vi = result.columns.indexOf(chart.y[0]);
  if (xi < 0 || si < 0 || vi < 0) return null;
  const keys = [...new Set(result.rows.map(r => String(r[si])))].slice(0, 8);
  const byX = new Map();
  for (const r of result.rows) {
    const k = String(r[si]); if (!keys.includes(k)) continue;
    if (!byX.has(r[xi])) byX.set(r[xi], Object.fromEntries(keys.map(n => [n, null])));
    byX.get(r[xi])[k] = r[vi];
  }
  return { result: { columns: [chart.x, ...keys], rows: [...byX].map(([x, v]) => [x, ...keys.map(n => v[n])]) }, chart: { ...chart, y: keys, series: undefined } };
}

// formats: {column: spec} from the cell's table tools, for values written on the chart.
export function ResultChart({result, chart, formats = null, onColor = null}) {
  if (!result || !chart || !Array.isArray(chart.y)) return null;
  return <ColumnFormats.Provider value={formats}>{isExtendedChart(chart.type)
    ? (validExtendedChart(chart,result) ? <ResultChartVariant key={chart.type} result={result} chart={chart}/> : null)
    : <CartesianChart result={result} chart={chart} onColor={onColor}/>}</ColumnFormats.Provider>;
}

// A legend entry that opens a short colour list: the colour is saved for this chart only.
const SWATCHES = ['#ED1131', '#FFD800', '#B79CF0', '#3B82F6', '#22C55E', '#F97316', '#14B8A6', '#EC4899', '#A3A3A3', '#FFFFFF'];
function LegendPick({name, open, own, onOpen, onClose, onColor, children}) {
  const box = useRef(null);
  useEffect(()=>{ if (!open) return;
    const out = e => { if (box.current && !box.current.contains(e.target)) onClose(); };
    const key = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', out); window.addEventListener('keydown', key);
    return ()=>{ window.removeEventListener('mousedown', out); window.removeEventListener('keydown', key); }; },[open]);
  return <span className="legend-pick" ref={box}>
    <button type="button" className="legend-button" aria-expanded={open} title={name + ' · 눌러서 색 바꾸기'} onClick={onOpen}>{children}</button>
    {open && <span className="legend-pop" role="dialog" aria-label={name + ' 색 고르기'}>
      <span className="legend-swatches">{SWATCHES.map(hex => <button type="button" key={hex} className="legend-swatch" style={{background: hex}} aria-label={'색 ' + hex} title={hex}
        onClick={()=>{ onColor(name, hex.toLowerCase()); onClose(); }}/>)}</span>
      <label className="legend-custom">다른 색<input type="color" aria-label={name + ' 색 직접 고르기'} defaultValue="#888888" onChange={e=>onColor(name, e.target.value, true)}/></label>
      {own && <button type="button" className="link small-link" onClick={()=>{ onColor(name, null); onClose(); }}>기본 색으로</button>}
    </span>}
  </span>;
}

// A result column's name as people read it: 평균_구속_kmh → 평균 구속 (km/h).
const UNIT = {kmh:'km/h', pct:'%', mps:'m/s'};
const plainName = name => String(name ?? '').replace(/_(kmh|pct|mps)$/i, (_, u) => ` (${UNIT[u.toLowerCase()]})`).replace(/_/g, ' ').trim();
function CartesianChart({result: input, chart: spec, onColor = null}) {
  const [hover,setHover] = useState(null);   // index of the row under the pointer
  const [pick,setPick] = useState(null);     // legend name whose colour list is open
  const tween = useTween();
  const {label, full:fullOf} = useLabels();
  if (!input || !spec || spec.type === 'none') return null;
  const wide = spec.series ? pivot(input, spec) : null;
  const result = wide ? wide.result : input, chart = wide ? wide.chart : spec;
  const xi = result.columns.indexOf(chart.x);
  const yNames = chart.y.filter(name => result.columns.includes(name));
  const ys = yNames.map(name => result.columns.indexOf(name));
  const y2Names = (chart.y2 ?? []).filter(name => result.columns.includes(name) && !yNames.includes(name));
  const y2s = y2Names.map(name => result.columns.indexOf(name));
  if (xi < 0 || !ys.length) return null;
  // An empty cell is "no value here", not zero: a line stops there instead of dropping to the axis.
  const blank = v => v === null || v === undefined || v === '';
  const N = v => blank(v) ? NaN : Number(v);
  // Lines keep rows where every series is empty (a stretch nobody observed shows as a gap, not as a shorter chart).
  // Bars draw the first 200 rows. Points and lines come from the whole result: up to 1,000, evenly spaced through the rows
  // beyond that (the first rows of a result in date order may be only its first weeks). A line with a series is drawn
  // from its rows per x after the pivot, so the same holds for it.
  const cloud = chart.type === 'scatter' || chart.type === 'line' || chart.type === 'area', cap = cloud ? 1000 : 200, thinned = cloud && result.rows.length > cap;
  const kept = thinned ? Array.from({ length: cap }, (_, i) => result.rows[Math.floor(i * result.rows.length / cap)]) : result.rows.slice(0, cap),
    anyValue = r => ys.some(i => Number.isFinite(N(r[i])));
  const rows = (spec.type === 'line' || spec.type === 'area') && kept.some(anyValue) ? kept : kept.filter(anyValue);
  if (!rows.length) return null;
  const stacked = chart.type === 'stacked';
  const refs = (chart.refLines ?? []).map(line => {
    if (Number.isFinite(line.value)) return line;
    const at = result.columns.indexOf(line.column);
    const v = at >= 0 ? Number(result.rows.find(r => Number.isFinite(Number(r[at])))?.[at]) : NaN;
    return Number.isFinite(v) ? { value: v, label: line.label || line.column } : null;
  }).filter(Boolean);
  // Range bands on a line chart: {low, high, of} — the area between two result columns, in the colour of the series `of`.
  const bands = (chart.type === 'line' ? chart.bands ?? [] : []).map(b => ({ lo: result.columns.indexOf(b.low), hi: result.columns.indexOf(b.high), s: yNames.indexOf(b.of), label: b.label }))
    .filter(b => b.lo >= 0 && b.hi >= 0 && b.s >= 0);
  const bandValues = bands.flatMap(b => rows.flatMap(r => [N(r[b.lo]), N(r[b.hi])]).filter(Number.isFinite));
  // Range whiskers on a bar chart: {of, low, high} — a line from low to high over each bar of the series `of`.
  const errors = (chart.type === 'bar' ? chart.errors ?? [] : []).map(e => ({ lo: result.columns.indexOf(e.low), hi: result.columns.indexOf(e.high), s: yNames.indexOf(e.of) }))
    .filter(e => e.lo >= 0 && e.hi >= 0 && e.s >= 0);
  bandValues.push(...errors.flatMap(e => rows.flatMap(r => [N(r[e.lo]), N(r[e.hi])]).filter(Number.isFinite)));
  // Stacked bars: the axis covers each category's positive and negative sums.
  const values = stacked ? rows.flatMap(r => { const v = ys.map(i => Number(r[i])).filter(Number.isFinite);
      return [v.filter(n => n > 0).reduce((a, b) => a + b, 0), v.filter(n => n < 0).reduce((a, b) => a + b, 0)]; })
    : [...rows.flatMap(r => ys.map(i => N(r[i])).filter(Number.isFinite)), ...refs.map(l => l.value), ...bandValues];
  const scatter = chart.type === 'scatter';
  const xsNum = scatter ? rows.map(r => blank(r[xi]) ? NaN : Number(r[xi])) : null;   // an empty x is not 0
  // Bars stand on zero: a bar's length is its value, and a cut axis makes small differences look huge (2026-12-17).
  // The close-up (axis starts just below the smallest bar, with a break mark and a caption) only when asked: chart.zero false.
  const lo = Math.min(...values), hi = Math.max(...values);
  // A line or a point says its value by height alone, so when the values sit close together the axis follows them
  // (141~146 from zero is a flat line). The caption says where the axis starts; chart.zero true keeps zero.
  const follows = chart.type === 'line' || scatter;
  const canZoom = (chart.type === 'bar' || follows) && values.length > 1 && lo > 0 && hi > lo;
  const closeTicks = canZoom ? niceTicks(lo - (hi - lo) * (follows ? .08 : .6), hi) : null;
  const zoom = canZoom && closeTicks[0] > 0 && (chart.zero === false || (follows && chart.zero !== true && (hi - lo) / hi < .5));
  // Bars always include zero at both ends (all-negative bars hang from 0, not from the top of the box), and negative bars
  // get a little room below so the value written under the longest one does not sit on the x labels (2026-12-17).
  const isBar = chart.type === 'bar' || stacked || chart.type === 'area', room = isBar && lo < 0 ? (Math.max(0, hi) - lo) * .1 : 0;
  const ticks = zoom ? closeTicks : niceTicks(Math.min(0, ...values) - room, isBar ? Math.max(0, ...values) : Math.max(...values));
  const floor = zoom ? ticks[0] : 0;
  const y = v => T + (H - T - B) * (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0]));
  const band = (W - L - R) / rows.length;
  let x = i => L + band * (i + .5);
  const xsFinite = scatter ? xsNum.filter(Number.isFinite) : [];
  let xTicks = null;
  if (scatter && xsFinite.length && xsFinite.length >= xsNum.filter((v, i) => !blank(rows[i][xi])).length) {
    // Rows without an x are left out (x(i) is NaN, so they draw no point and join no line).
    const xt = niceTicks(Math.min(...xsFinite), Math.max(...xsFinite)), at = v => L + (W - L - R) * ((v - xt[0]) / (xt.at(-1) - xt[0]));
    x = i => at(xsNum[i]);
    xTicks = xt.map(t => [at(t), t]);   // the x axis is a number line: its values are written under it
  }
  const labels = rows.map(r => r[xi]);
  const legend = ys.length > 1 || y2s.length > 0 || chart.type !== 'bar';
  const paint = painter(spec), ink = s => { const lead = spec.colors?.[yNames[s]] ? -1 : yNames.indexOf(chart.follows?.[yNames[s]]); return lead >= 0 ? paint(yNames[lead], lead) : paint(yNames[s], s); },   // a forecast wears its own series' colour
     ink2 = s => spec.colors?.[y2Names[s]] ?? PALETTE[3];
  // Second (right) axis for y2 series, drawn as lines.
  let right = null;
  if (y2s.length) {
    const v2 = rows.flatMap(r => y2s.map(i => Number(r[i])).filter(Number.isFinite));
    if (v2.length) { const t2 = niceTicks(Math.min(0, ...v2), Math.max(...v2));
      right = { ticks: t2, y: v => T + (H - T - B) * (1 - (v - t2[0]) / (t2.at(-1) - t2[0])) }; }
  }
  // Pointer → the nearest row (by column for bars/lines, by distance for scatter).
  const full = v => typeof v === 'number' ? v.toLocaleString('ko-KR', {maximumFractionDigits: 4}) : String(v ?? '—');
  function move(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * W, py = (event.clientY - box.top) / box.height * H;
    if (px < L - 4 || px > W - R + 4) { setHover(null); return; }
    let at;
    if (scatter) { let best = Infinity;
      rows.forEach((r, i) => ys.forEach(col => { const d = (x(i) - px) ** 2 + (y(Number(r[col])) - py) ** 2; if (d < best) { best = d; at = i; } })); }
    else at = Math.min(rows.length - 1, Math.max(0, Math.floor((px - L) / band)));
    setHover(at ?? null);
  }
  const at = hover !== null && hover < rows.length ? hover : null;
  const tipTop = at === null ? 0 : Math.min(...[...ys.map(col => y(N(rows[at][col]))), ...(right ? y2s.map(col => right.y(N(rows[at][col]))) : [])].filter(Number.isFinite), H - B);
  // What is drawn: the same rows with their numbers on the way to the current values.
  const moving = tween(rows.map(r => [...ys, ...y2s].map(col => Number(r[col]))));
  const drawRows = rows.map((r, i) => { const c = [...r]; [...ys, ...y2s].forEach((col, k) => { c[col] = moving[i]?.[k] ?? r[col]; }); return c; });
  // Points of one series; null where the cell is empty, so the path can lift the pen there.
  const lineFor = (col, yScale) => drawRows.map((r, i) => { const v = yScale(Number(r[col])); return blank(rows[i][col]) || !Number.isFinite(v) ? null : [x(i), v]; });
  const pathOf = points => points.map((p, i) => p ? (i && points[i - 1] ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1) : '').filter(Boolean).join(' ');
  return <figure className="chart-card">
    <div className="chart-plot"><Frame ticks={ticks} y={y} x={x} labels={scatter ? [] : labels} xTicks={xTicks} caption={`${chart.x}별 ${chart.y.join(', ')}`} right={right} onMove={move} onLeave={()=>setHover(null)}>
      {at !== null && !scatter && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} strokeWidth="1" strokeDasharray="3 3" style={{stroke: 'var(--muted)'}} pointerEvents="none"/>}
      {stacked && drawRows.map((r, i) => { let up = 0, down = 0;
        return ys.map((col, s) => { const v = Number(r[col]); if (!Number.isFinite(v) || v === 0) return null;
          const base = v > 0 ? up : down; if (v > 0) up += v; else down += v;
          const w = Math.max(3, band * .62), left = L + band * i + band * .19;
          return <rect key={s + '-' + i} x={left} width={w} y={Math.min(y(base), y(base + v))} height={Math.abs(y(base + v) - y(base))}
            style={{fill: ink(s)}}><title>{labels[i]} · {yNames[s]}: {rows[i][col]}</title></rect>; }); })}
      {right && y2s.map((col, s) => { const pts = lineFor(col, right.y); return <g key={'y2' + s}>
        <path d={pathOf(pts)} fill="none" strokeWidth="2.4" strokeDasharray={s ? '6 4' : undefined} style={{stroke: ink2(s)}}/>
        {pts.filter(Boolean).length <= 40 && pts.filter(Boolean).map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3" style={{fill: ink2(s)}}/>)}</g>; })}
      {refs.map((line, k) => <g key={'ref' + k}>
        <line x1={L} x2={W - R} y1={y(line.value)} y2={y(line.value)} strokeDasharray="5 4" strokeWidth="1.5" style={{stroke: 'var(--danger)'}}/>
        <text x={W - R - 4} y={y(line.value) - 5} textAnchor="end" fontSize="11" style={{fill: 'var(--danger)'}}>{(line.label ? line.label + ' ' : '') + fmt(line.value)}</text></g>)}
      {zoom && <path d={`M${L - 5} ${H - B - 3} l10 -4 M${L - 5} ${H - B - 8} l10 -4`} fill="none" strokeWidth="1.5" style={{stroke: 'var(--muted)'}}><title>세로축이 0에서 시작하지 않습니다</title></path>}
      {chart.type === 'bar' && ys.map((col, s) => drawRows.map((r, i) => {
        const v = Number(r[col]); if (!Number.isFinite(v)) return null;
        // Bars of one group keep a little air between them so each reads as its own bar.
        const slot = Math.max(2, band * .72 / ys.length), w = ys.length > 1 ? Math.max(2, slot * .84) : slot;
        const left = L + band * i + band * .14 + slot * s + (slot - w) / 2;
        return <g key={s + '-' + i}><rect x={left} width={w} y={Math.min(y(v), y(floor))} height={Math.abs(y(floor) - y(v))} rx="2"
          style={{fill: ink(s)}}><title>{labels[i]} · {chart.y[s]}: {rows[i][col]}</title></rect>
          {/* Few bars, one series: write the value on the bar so it reads without hovering. */}
          {errors.filter(e => e.s === s).map((e, k) => { const lo = Number(rows[i][e.lo]), hi = Number(rows[i][e.hi]); if (blank(rows[i][e.lo]) || blank(rows[i][e.hi]) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
            const cx = left + w / 2, cap = Math.min(10, w * .3);
            return <g key={'err' + k} className="bar-range" pointerEvents="none"><line x1={cx} x2={cx} y1={y(lo)} y2={y(hi)}/><line x1={cx - cap} x2={cx + cap} y1={y(lo)} y2={y(lo)}/><line x1={cx - cap} x2={cx + cap} y1={y(hi)} y2={y(hi)}/></g>; })}
          {rows.length * ys.length <= 12 && (ys.length === 1 || w >= 30) && <text x={left + w / 2} y={v >= 0 ? y(errors.some(e => e.s === s && Number.isFinite(Number(rows[i][e.hi])) && !blank(rows[i][e.hi])) ? Math.max(v, ...errors.filter(e => e.s === s).map(e => Number(rows[i][e.hi])).filter(Number.isFinite)) : v) - 6 : y(v) + 14} textAnchor="middle" fontSize="12"
            className={ys.length > 1 ? 'bar-value is-tight' : 'bar-value'}>{label(v, chart.y[s])}</text>}</g>;
      }))}
      {bands.map((b, k) => { const pts = rows.map((r, i) => { const lo = Number(r[b.lo]), hi = Number(r[b.hi]);
          return blank(r[b.lo]) || blank(r[b.hi]) || !Number.isFinite(lo) || !Number.isFinite(hi) ? null : [x(i), y(lo), y(hi)]; }).filter(Boolean);
        if (pts.length < 2) return null;
        const d = 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[2].toFixed(1)).join(' L') + ' L' + [...pts].reverse().map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') + ' Z';
        return <path key={'band' + k} d={d} stroke="none" style={{fill: ink(b.s), opacity: .16}} pointerEvents="none"/>; })}
      {(chart.type === 'line' || chart.type === 'area') && ys.map((col, s) => {
        const all = lineFor(col, y), points = all.filter(Boolean);
        const d = pathOf(all);
        return <g key={s}>
          {chart.type === 'area' && points.length > 1 && <path d={`${d} L${points.at(-1)[0]} ${y(Math.max(0, ticks[0]))} L${points[0][0]} ${y(Math.max(0, ticks[0]))} Z`}
            style={{fill: ink(s), opacity: .16}}/>}
          <path d={d} fill="none" strokeWidth="2.4" strokeLinejoin="round" strokeDasharray={chart.dashed?.includes(yNames[s]) ? '7 5' : undefined} style={{stroke: ink(s)}}/>
          {points.length <= 40 && !chart.dashed?.includes(yNames[s]) && points.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3.2" style={{fill: ink(s)}}/>)}
        </g>;
      })}
      {/* A scatter series may leave cells empty (one row per observation of one series): those are not zero. chart.connect joins a series' points in row order. */}
      {scatter && chart.connect && ys.map((col, s) => { const pts = drawRows.map((r, i) => blank(rows[i][col]) || !Number.isFinite(x(i)) || !Number.isFinite(Number(r[col])) ? null : `${x(i)},${y(Number(r[col]))}`).filter(Boolean);
        return pts.length > 1 && <polyline key={'link' + s} points={pts.join(' ')} fill="none" strokeWidth="1.6" strokeLinejoin="round" style={{stroke: ink(s), opacity: .75}} pointerEvents="none"/>; })}
      {scatter && ys.map((col, s) => drawRows.map((r, i) => Number.isFinite(x(i)) && !blank(rows[i][col]) && Number.isFinite(Number(r[col])) &&
        <circle key={s + '-' + i} cx={x(i)} cy={y(Number(r[col]))} r={chart.connect || rows.length > 300 ? 2.6 : 3.6} style={{fill: ink(s), opacity: rows.length > 300 ? .55 : .8}}/>))}
      {at !== null && !stacked && ys.map((col, s) => { const v = N(rows[at][col]); return Number.isFinite(v) &&
        <circle key={'h' + s} cx={chart.type === 'bar' ? L + band * at + band * .14 + Math.max(2, band * .72 / ys.length) * (s + .5) : x(at)} cy={y(v)} r="5.5" strokeWidth="2"
          style={{fill: ink(s), stroke: 'var(--surface)'}} pointerEvents="none"/>; })}
      {at !== null && right && y2s.map((col, s) => { const v = N(rows[at][col]); return Number.isFinite(v) &&
        <circle key={'h2' + s} cx={x(at)} cy={right.y(v)} r="5.5" strokeWidth="2" style={{fill: ink2(s), stroke: 'var(--surface)'}} pointerEvents="none"/>; })}
    </Frame>
    {at !== null && <div className={'chart-tip' + (x(at) > W * .62 ? ' is-left' : '')} role="status"
      style={{left: (x(at) / W * 100) + '%', top: (Math.max(T, tipTop) / H * 100) + '%'}}>
      <b>{scatter ? `${plainName(chart.x)}: ${full(rows[at][xi])}` : String(labels[at] ?? '')}</b>
      {yNames.map((name, s) => <span key={name}><i style={{background: ink(s)}}/>{plainName(name)}<em>{typeof rows[at][ys[s]] === 'number' ? fullOf(rows[at][ys[s]], name) : full(rows[at][ys[s]])}</em></span>)}
      {y2Names.map((name, s) => <span key={name}><i style={{background: ink2(s)}}/>{plainName(name)}<em>{full(rows[at][y2s[s]])}</em></span>)}
    </div>}</div>
    <figcaption>{legend && yNames.map((name, s) => { const mark = chart.dashed?.includes(name) ? <i className="dash" style={{borderColor: ink(s)}}/> : <i style={{background: ink(s)}}/>;
        return onColor ? <LegendPick key={name} name={name} open={pick === name} own={Boolean(spec.colors?.[name])} onOpen={()=>setPick(pick === name ? null : name)} onClose={()=>setPick(null)} onColor={onColor}>{mark}{plainName(name)}</LegendPick>
          : <span key={name}>{mark}{plainName(name)}</span>; })}
      {y2Names.map((name, s) => { const mark = <i className="dash" style={{borderColor: ink2(s)}}/>;
        return onColor ? <LegendPick key={name} name={name} open={pick === name} own={Boolean(spec.colors?.[name])} onOpen={()=>setPick(pick === name ? null : name)} onClose={()=>setPick(null)} onColor={onColor}>{mark}{plainName(name)} (오른쪽 축)</LegendPick>
          : <span key={name}>{mark}{plainName(name)} (오른쪽 축)</span>; })}
      {bands.filter(b => b.label).map((b, k) => <span key={'band' + k}><i style={{background: ink(b.s), opacity: .3}}/>{b.label}</span>)}
      <small>{zoom ? `세로축 ${fmt(ticks[0])}부터 · ` : ''}{legend ? '' : `${plainName(yNames[0])} · `}{plainName(chart.x)} · {rows.length}개{result.rows.length > rows.length ? ` (${thinned ? '고르게 뽑은' : '처음'} ${rows.length}개)` : ''}{input.truncated ? ` · 결과 ${input.total ? input.total.toLocaleString('ko-KR') + '행' : '1,000행 이상'} 중 ${input.sampled ? `고르게 뽑은 ${input.rows.length.toLocaleString('ko-KR')}행으로 그림` : '앞부분만 그림 — 차트용으로 집계해 달라고 요청하세요'}` : ''}</small></figcaption>
  </figure>;
}

// Timestral: recent history, forecast P50 (dashed) and the P10–P90 band;
// in a backtest the hidden weeks' actual values are drawn on top.
export function ForecastChart({result}) {
  const history = result.history ?? [];
  const actual = result.actual ?? [];
  const forecast = result.forecast ?? [];
  const weeks = [...history.map(p => p.week), ...forecast.map(p => p.week)];
  const values = [...history.map(p => p.value), ...actual.map(p => p.value), ...forecast.flatMap(p => [p.p10, p.p90])]
    .filter(v => Number.isFinite(v));
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const y = v => T + (H - T - B) * (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0]));
  const step = (W - L - R) / Math.max(1, weeks.length - 1);
  const x = i => L + step * i;
  const h = history.length;
  const line = pts => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const hist = history.map((p, i) => [x(i), p.value]).filter(p => p[1] !== null).map(([a, v]) => [a, y(v)]);
  const last = history.at(-1);
  const f50 = [[x(h - 1), y(last.value ?? forecast[0].p50)], ...forecast.map((p, i) => [x(h + i), y(p.p50)])];
  const bandPath = 'M' + [[x(h - 1), y(last.value ?? forecast[0].p50)], ...forecast.map((p, i) => [x(h + i), y(p.p90)])]
    .map(p => p.join(' ')).join(' L') + ' L' + [...forecast.map((p, i) => [x(h + i), y(p.p10)]).reverse(), [x(h - 1), y(last.value ?? forecast[0].p50)]]
    .map(p => p.join(' ')).join(' L') + ' Z';
  const act = actual.map((p, i) => p.value === null ? null : [x(h + i), y(p.value)]).filter(Boolean);
  const [at, move, leave] = usePoint(weeks.length, step);
  const fc = at !== null && at >= h ? forecast[at - h] : null, real = at === null ? null : at < h ? history[at]?.value : actual[at - h]?.value;
  return <figure className="chart-card">
    <div className="chart-plot"><Frame ticks={ticks} y={y} x={x} labels={weeks} caption="Timestral 예측" onMove={move} onLeave={leave}>
      <rect x={x(h - 1)} y={T} width={x(weeks.length - 1) - x(h - 1) + 8} height={H - T - B} style={{fill: 'var(--surface-2)'}}/>
      <text x={L + 8} y={T + 14} fontSize="12">학습 구간 · {h}주 표시</text>
      <text x={W - R - 4} y={T + 14} fontSize="12" textAnchor="end">{result.kind === 'backtest' ? '시험 구간 · 모델이 못 본 4주' : '예측 4주'}</text>
      <path d={bandPath} style={{fill: 'var(--accent-line)', opacity: .22}}/>
      <path d={line(hist)} fill="none" strokeWidth="2.4" style={{stroke: 'var(--chart-ink)'}}/>
      <path d={line(f50)} fill="none" strokeWidth="2.4" strokeDasharray="7 5" style={{stroke: 'var(--accent-line)'}}/>
      {f50.slice(1).map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3.4" style={{fill: 'var(--accent-line)'}}/>)}
      {act.length > 0 && <path d={line([[x(h - 1), y(last.value)], ...act])} fill="none" strokeWidth="2.4" style={{stroke: 'var(--chart-ink)'}}/>}
      {act.map((p, i) => <circle key={'a' + i} cx={p[0]} cy={p[1]} r="3.6" style={{fill: 'var(--chart-ink)'}}/>)}
      {at !== null && <Guide x={x(at)}/>}
      {at !== null && Number.isFinite(real) && <circle cx={x(at)} cy={y(real)} r="5.5" strokeWidth="2" style={{fill: 'var(--chart-ink)', stroke: 'var(--surface)'}} pointerEvents="none"/>}
      {fc && <circle cx={x(at)} cy={y(fc.p50)} r="5.5" strokeWidth="2" style={{fill: 'var(--accent-line)', stroke: 'var(--surface)'}} pointerEvents="none"/>}
    </Frame>
    {at !== null && <Tip x={x(at)} top={y(fc ? fc.p50 : real ?? ticks[0])} title={`${weeks[at]} 주${fc ? (result.kind === 'backtest' ? ' · 시험 구간' : ' · 예측') : ''}`}>
      {Number.isFinite(real) && <span><i style={{background: 'var(--chart-ink)'}}/>실제<em>{num(real)}</em></span>}
      {fc && <span><i style={{background: 'var(--accent-line)'}}/>예측(P50)<em>{num(fc.p50)}</em></span>}
      {fc && <span><i style={{background: 'var(--accent-line)', opacity: .35}}/>80% 구간<em>{num(fc.p10)} ~ {num(fc.p90)}</em></span>}
      {fc && Number.isFinite(real) && real !== 0 && <span>오차<em>{((fc.p50 - real) / Math.abs(real) * 100).toFixed(1)}%{real >= fc.p10 && real <= fc.p90 ? ' · 구간 안' : ' · 구간 밖'}</em></span>}
    </Tip>}</div>
    <figcaption><span><i style={{background: 'var(--chart-ink)'}}/>실제</span>
      <span><i className="dash" style={{borderColor: 'var(--accent-line)'}}/>예측 (Timestral P50)</span>
      <span><i style={{background: 'var(--accent-line)', opacity: .35}}/>80% 예측 구간</span>
      <small>{result.valueColumn} · 주 단위 합계</small></figcaption>
  </figure>;
}

// Anomaly specialist: the series, the band of expected values around the
// neighbours' median, and the flagged points in red.
export function AnomalyChart({result}) {
  const pts = result.points ?? [];
  const [at, move, leave] = usePoint(pts.length, (W - L - R) / Math.max(1, pts.length - 1));
  if (pts.length < 2) return null;
  const values = pts.flatMap(p => [p.value, p.low, p.high]).filter(v => Number.isFinite(v));
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const y = v => T + (H - T - B) * (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0]));
  const step = (W - L - R) / Math.max(1, pts.length - 1);
  const x = i => L + step * i;
  const segments = key => { const out = []; let cur = [];
    pts.forEach((p, i) => { if (Number.isFinite(p[key])) cur.push([x(i), y(p[key])]); else if (cur.length) { out.push(cur); cur = []; } });
    if (cur.length) out.push(cur); return out; };
  const path = seg => seg.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const band = [];
  { let up = [], down = [];
    const flush = () => { if (up.length > 1) band.push('M' + up.map(p => p.join(' ')).join(' L') + ' L' + down.reverse().map(p => p.join(' ')).join(' L') + ' Z'); up = []; down = []; };
    pts.forEach((p, i) => { if (!p.edge && Number.isFinite(p.low) && Number.isFinite(p.high)) { up.push([x(i).toFixed(1), y(p.high).toFixed(1)]); down.push([x(i).toFixed(1), y(p.low).toFixed(1)]); } else flush(); });
    flush(); }
  const unit = result.grain === 'day' ? '일' : '주';
  const p = at === null ? null : pts[at];
  return <figure className="chart-card">
    <div className="chart-plot"><Frame ticks={ticks} y={y} x={x} labels={pts.map(p => p.t)} caption="이상치 탐지" onMove={move} onLeave={leave}>
      {band.map((d, i) => <path key={i} d={d} style={{fill: 'var(--accent-line)', opacity: .16}}/>)}
      {segments('expected').map((s, i) => <path key={'e' + i} d={path(s)} fill="none" strokeWidth="1.6" strokeDasharray="5 4" style={{stroke: 'var(--accent-line)'}}/>)}
      {segments('value').map((s, i) => <path key={'v' + i} d={path(s)} fill="none" strokeWidth="2" style={{stroke: 'var(--chart-ink)'}}/>)}
      {pts.map((p, i) => p.anomaly && <g key={'a' + i}><circle cx={x(i)} cy={y(p.value)} r="5.5" style={{fill: 'var(--danger)', stroke: 'var(--surface)', strokeWidth: 1.5}}/>
        <title>{`${p.t} · ${num(p.value)} (기대 ${num(Math.round(p.expected))}, z ${p.z})`}</title></g>)}
      {p && <Guide x={x(at)}/>}
      {p && Number.isFinite(p.value) && !p.anomaly && <circle cx={x(at)} cy={y(p.value)} r="5" strokeWidth="2" style={{fill: 'var(--chart-ink)', stroke: 'var(--surface)'}} pointerEvents="none"/>}
    </Frame>
    {p && <Tip x={x(at)} top={y(Number.isFinite(p.value) ? p.value : ticks[0])} title={p.t + (p.anomaly ? ' · 이상치' : '')}>
      <span><i style={{background: p.anomaly ? 'var(--danger)' : 'var(--chart-ink)'}}/>실제<em>{num(p.value)}</em></span>
      {Number.isFinite(p.expected) && <span><i style={{background: 'var(--accent-line)'}}/>기대값<em>{num(p.expected)}</em></span>}
      {Number.isFinite(p.low) && !p.edge && <span><i style={{background: 'var(--accent-line)', opacity: .3}}/>정상 범위<em>{num(p.low)} ~ {num(p.high)}</em></span>}
      {p.anomaly && Number.isFinite(p.expected) && p.expected !== 0 && <span>기대값 대비<em>{((p.value - p.expected) / Math.abs(p.expected) * 100).toFixed(0)}% · z {p.z}</em></span>}
    </Tip>}</div>
    <figcaption><span><i style={{background: 'var(--chart-ink)'}}/>실제</span>
      <span><i className="dash" style={{borderColor: 'var(--accent-line)'}}/>기대값(이웃 중앙값)</span>
      <span><i style={{background: 'var(--accent-line)', opacity: .3}}/>정상 범위</span>
      <span><i style={{background: 'var(--danger)'}}/>이상치 {result.anomalies.length}개</span>
      <small>{result.valueColumn} · {unit} 단위 합계</small></figcaption>
  </figure>;
}

// Contribution specialist: how the total change between two periods is made up.
// Each bar starts where the previous one ended; the last bar is the total change.
export function WaterfallChart({result}) {
  const items = result.items ?? [];
  const steps = []; let run = 0;
  for (const it of items) { steps.push({...it, from: run, to: run + it.delta}); run += it.delta; }
  steps.push({name: '전체 변화', delta: result.totalDelta, from: 0, to: result.totalDelta, total: true});
  const left = 76; // Fits a signed millionth on the vertical axis.
  const band = (W - left - R) / steps.length;
  const [at, move, leave] = usePoint(steps.length, band, .5, left);
  if (!items.length) return null;
  const ticks = niceTicks(Math.min(0, ...steps.map(s => Math.min(s.from, s.to))), Math.max(0, ...steps.map(s => Math.max(s.from, s.to))), 5, 1e-6);
  const y = v => T + (H - T - B) * (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0]));
  const x = i => left + band * (i + .5), w = Math.max(6, band * .58);
  const fill = s => s.total ? 'var(--accent-line)' : s.delta >= 0 ? 'var(--ok)' : 'var(--danger)';
  // Large changes on the bars are shortened the way Settings says.
  const signed = v => Math.abs(v) >= 1e4 ? (v > 0 ? '+' : '') + formatCompact(v) : formatContribution(v, true);
  const formatTick = v => Math.abs(v) >= 1e4 ? fmt(v) : formatContribution(v);
  const p = at === null ? null : steps[at];
  return <figure className="chart-card">
    <div className="chart-plot"><Frame ticks={ticks} y={y} x={x} labels={steps.map(s => s.name)} left={left} formatTick={formatTick} caption="기여도 분해" onMove={move} onLeave={leave}>
      <line x1={left} x2={W - R} y1={y(0)} y2={y(0)} strokeWidth="1" style={{stroke: 'var(--muted)'}}/>
      {steps.map((s, i) => <g key={i} className="rise" style={{animationDelay: (i * 45) + 'ms'}}>
        <rect x={x(i) - w / 2} width={w} y={Math.min(y(s.from), y(s.to))} height={Math.max(1.5, Math.abs(y(s.to) - y(s.from)))} rx="2" style={{fill: fill(s), opacity: s.total ? 1 : .85}}/>
        {!s.total && i < steps.length - 2 && <line x1={x(i) + w / 2} x2={x(i + 1) - w / 2} y1={y(s.to)} y2={y(s.to)} strokeWidth="1" strokeDasharray="3 3" style={{stroke: 'var(--chart-muted)'}}/>}
        {steps.length <= 10 && <text x={x(i)} y={(s.delta >= 0 ? Math.min(y(s.from), y(s.to)) - 6 : Math.max(y(s.from), y(s.to)) + 14)} textAnchor="middle" fontSize="12" className="bar-value">{signed(s.delta)}</text>}
      </g>)}
      {p && <Guide x={x(at)}/>}
    </Frame>
    {p && <Tip x={x(at)} top={y(Math.max(p.from, p.to))} title={p.name}>
      <span>직전 {result.weeks}주<em>{formatContribution(p.total ? result.earlier.total : p.before)}</em></span>
      <span>최근 {result.weeks}주<em>{formatContribution(p.total ? result.later.total : p.after)}</em></span>
      <span><i style={{background: fill(p)}}/>변화<em>{signed(p.delta)}{(p.total ? result.totalChangePct : p.changePct) !== null ? ` (${signed(p.total ? result.totalChangePct : p.changePct)}%)` : ''}</em></span>
      {!p.total && p.sharePct !== null && <span>전체 변화에서<em>{formatContribution(p.sharePct)}%</em></span>}
    </Tip>}</div>
    <figcaption>{items.some(s => s.delta >= 0) && <span><i style={{background: 'var(--ok)'}}/>늘어남</span>}{items.some(s => s.delta < 0) && <span><i style={{background: 'var(--danger)'}}/>줄어듦</span>}
      <span><i style={{background: 'var(--accent-line)'}}/>전체 변화</span>
      <small>{result.valueColumn} · {result.groupColumn}별 · {result.earlier.from}~{result.earlier.to} → {result.later.from}~{result.later.to}</small></figcaption>
  </figure>;
}

// Correlation heatmap: Pearson r per pair, blue (−) to purple (+).
export function CorrelationGrid({result}) {
  const at = new Map(result.pairs.map(p => [p.x + '\u0000' + p.y, p]));
  const get = (a, b) => a === b ? {pearson:1} : at.get(a + '\u0000' + b) ?? at.get(b + '\u0000' + a);
  const color = r => r === null || r === undefined ? 'transparent' : r >= 0
    ? `color-mix(in srgb, var(--accent) ${Math.round(Math.abs(r) * 85)}%, transparent)` : `color-mix(in srgb, #4f8ef7 ${Math.round(Math.abs(r) * 85)}%, transparent)`;
  return <div className="corr-grid" role="table" aria-label="상관 계수 열 지도" style={{gridTemplateColumns:`minmax(90px,max-content) repeat(${result.columns.length}, minmax(54px,1fr))`}}>
    <span role="columnheader"/>{result.columns.map(c=><span key={c} role="columnheader" className="corr-head" title={c}>{c}</span>)}
    {result.columns.map(row=>[<span key={row} role="rowheader" className="corr-head" title={row}>{row}</span>,
      ...result.columns.map(col=>{ const p = get(row, col); const r = p?.pearson;
        return <span key={row + col} role="cell" className="corr-cell" style={{background:color(r)}}
          title={p && row !== col ? `${row} × ${col}: r=${r} (p=${p.pearsonP}), ρ=${p.spearman} · n=${p.n}` : undefined}>{r === null || r === undefined ? '—' : r.toFixed(2)}</span>; })])}
  </div>;
}

