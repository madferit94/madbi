'use client';

import {useLabels} from './useNumberPrefs';
import {useLayoutEffect,useMemo,useRef} from 'react';
import {W,H,L,R,T,B,PALETTE,painter,niceTicks,fmt,Frame,usePoint,Tip,Guide} from './ChartFrame';
import {boxData,categoryData,donutData,heatScale,histogramData,percentages,spreadCounts,waterfallData} from '../lib/result-chart-data.mjs';

const full = new Intl.NumberFormat('ko-KR',{maximumSignificantDigits:16});
const number = v => v == null ? '—' : full.format(v);
const label = v => v == null || v === '' ? '(빈 값)' : String(v);
const colour = i => PALETTE[i % PALETTE.length];
const axisLabel = v => v !== 0 && Math.abs(v)<.01 ? v.toExponential(1) : fmt(v);

function numericAxis(values, zero=false) {
  let low=zero ? 0 : Infinity, high=zero ? 0 : -Infinity;
  for (const v of values) if (Number.isFinite(v)) { low=Math.min(low,v); high=Math.max(high,v); }
  if (!Number.isFinite(low)) {low=0; high=1;}
  if (low===high) {
    const pad=Math.max(Math.abs(low)/10,1);
    if (!zero || low!==0) low=Math.max(-Number.MAX_VALUE,low-pad);
    high=Math.min(Number.MAX_VALUE,high+pad);
  }
  const span=high-low;
  // For tiny ranges and extreme exponents, keep ticks distinct and interpolation finite.
  const plain=span>=1e-5 && span<=1e15 && span>Math.max(Math.abs(low),Math.abs(high))*1e-10;
  const ticks=plain ? niceTicks(low,high) : [...new Set(Array.from({length:5},(_,i)=>low*(1-i/4)+high*(i/4)))];
  const a=ticks[0], b=ticks.at(-1);
  const fraction=v=>Number.isFinite(b-a) ? (v-a)/(b-a) : (v/2-a/2)/(b/2-a/2);
  return {ticks,fraction,y:v=>H-B-(H-T-B)*fraction(v)};
}

function keyEvents(i,set,clear,focus) {
  return {tabIndex:0,role:'group','data-chart-mark':true,onMouseEnter:()=>set(i),onMouseMove:()=>set(i),
    onMouseLeave:clear,onFocus:()=>focus(i),onBlur:()=>focus(null),onKeyDown:e=>{if(e.key==='Escape') focus(null);}};
}
function Legend({series,paint=(_,i)=>colour(i)}) {
  return series.map((name,i)=><span key={name}><i style={{background:paint(name,i)}}/>{name}</span>);
}
function RowCount({result}) {
  // A box plot or histogram of a long result keeps rows evenly spaced through all of it, not the first ones.
  if (result.sampled) return ` · 전체 ${Number(result.total).toLocaleString('ko-KR')}행 중 ${result.rows.length.toLocaleString('ko-KR')}행을 고르게 뽑아 그림`;
  return result.truncated ? ` · 앞 ${result.rows.length.toLocaleString('ko-KR')}행 기준` : null;
}
const spanLine = (name,value) => <span key={name}>{name}<em>{value}</em></span>;

function Histogram({result,chart}) {
  const col=result.columns.indexOf(chart.y[0]);
  const {bins,n,missing,invalid}=useMemo(()=>histogramData(result.rows,col,chart.bins),[result.rows,col,chart.bins]);
  // Drawn from evenly picked rows, a bar's height is its share of the values: a count of picked rows is not a count of the data.
  const share=Boolean(result.sampled)&&n>0, value=b=>share ? b.count/n*100 : b.count;
  // Rows picked by value carry the exact number of values and blanks of the whole result.
  const whole=useMemo(()=>spreadCounts(result,chart)?.get(null) ?? null,[result,chart]);
  const pct=v=>number(Math.round(v*10)/10)+'%';
  const band=(W-L-R)/Math.max(1,bins.length);
  const [at,move,clear,set,focus]=usePoint(bins.length,band,.5);
  const ticks=share ? niceTicks(0,Math.max(...bins.map(value)),5) : niceTicks(0,Math.max(1,...bins.map(b=>b.count)),5,1);
  const max=share ? ticks.at(-1) : Math.ceil(ticks.at(-1));
  const countTicks=share ? ticks : [...new Set([...ticks.filter(Number.isInteger),max])];
  const y=v=>H-B-(H-T-B)*v/max;
  const x=i=>L+(i+.5)*band;
  const interval=i=>`[${number(bins[i].lower)}, ${number(bins[i].upper)}${i===bins.length-1 ? ']' : ')'}`;
  const shown=bins[at];
  const edgeTickIndexes=[...new Set(Array.from({length:5},(_,i)=>Math.round(bins.length*i/4)))];
  return <figure className="chart-card result-variant" data-chart-type="histogram">
    {bins.length>0 && <div className="chart-plot"><Frame interactive ticks={countTicks} formatTick={share ? v=>axisLabel(v)+'%' : undefined} y={y} x={x} labels={[]}
      caption={chart.y[0]+' 히스토그램'} onMove={move} onLeave={clear}>
      {bins.map((b,i)=><g key={i} {...keyEvents(i,set,clear,focus)} aria-label={interval(i)+' · '+(share ? pct(value(b))+'(뽑은 '+b.count+'건)' : b.count+'건')}
        data-lower={b.lower} data-upper={b.upper} data-count={b.count}>
        <rect x={L+i*band} y={T} width={band} height={H-B-T} fill="transparent"/>
        <rect key={b.count} className="rise" x={L+i*band+.5} y={y(value(b))} width={Math.max(0,band-1)}
          height={H-B-y(value(b))} fill={painter(chart)(chart.y[0],0)}/>
      </g>)}
      {at!==null && <Guide x={x(at)}/>}
      {edgeTickIndexes.map(i=><text key={i} x={L+i*band} y={H-B+20} textAnchor={i===0?'start':i===bins.length?'end':'middle'} fontSize="12">
        {axisLabel(i===bins.length?bins.at(-1).upper:bins[i].lower)}</text>)}
    </Frame>{shown && <Tip x={x(at)} top={y(value(shown))} title={interval(at)}>{share ? [spanLine('비율',pct(value(shown))),spanLine('뽑은 건수',number(shown.count))] : spanLine('건수',shown.count)}</Tip>}</div>}
    <figcaption><span>{chart.y[0]} · 히스토그램</span><small>{!n ? '수치 없음' : !share ? bins.length+'개 구간 · '+number(n)+'개 값 · 빈 값 '+number(missing)+'개 제외'+(invalid ? ' · 숫자 이외 '+number(invalid)+'개 제외' : '')
      : bins.length+'개 구간'+(whole ? ' · 값 '+number(whole.values)+'개 · 빈 값 '+number(whole.blanks)+'개 제외' : '')+' · 세로축은 비율'}<RowCount result={result}/></small></figcaption>
  </figure>;
}

function BoxChart({result,chart}) {
  const xi=chart.x ? result.columns.indexOf(chart.x) : -1, yi=result.columns.indexOf(chart.y[0]);
  const groups=useMemo(()=>boxData(result.rows,xi,yi),[result.rows,xi,yi]);
  const band=(W-L-R)/Math.max(1,groups.length), x=i=>L+band*(i+.5), half=Math.min(40,band*.32);
  const [at,move,clear,set,focus]=usePoint(groups.length,band,.5);
  const {ticks,y}=numericAxis(groups.flatMap(g=>[g.min,g.max]));
  const active=groups[at];
  // Rows picked by value carry each group's exact n (outliers are then estimated); rows picked otherwise show the picked n.
  const counts=useMemo(()=>result.sampled ? spreadCounts(result,chart) : null,[result,chart]);
  const picked=result.sampled && !counts ? '뽑은 ' : '';
  const stats=g=>{ const exact=counts?.get(xi<0 ? null : g.group);
    return [[picked+'n',number(exact ? exact.values : g.n)],['최솟값',number(g.min)],['1사분위',number(g.q1)],['중앙값',number(g.median)],['3사분위',number(g.q3)],
      ['최댓값',number(g.max)],[picked+'이상값',exact ? '약 '+number(Math.round(g.outliers.length/g.n*exact.values)) : number(g.outliers.length)]]; };
  return <figure className="chart-card result-variant" data-chart-type="box">
    {groups.length>0 && <div className="chart-plot"><Frame interactive ticks={ticks} formatTick={axisLabel} y={y} x={x}
      labels={groups.map(g=>label(g.group))} caption={chart.y[0]+' 상자 그림'} onMove={move} onLeave={clear}>
      {groups.map((g,i)=><g key={i} {...keyEvents(i,set,clear,focus)} aria-label={label(g.group)+' · '+stats(g).map(([k,v])=>k+' '+v).join(' · ')}
        data-group={label(g.group)} data-n={g.n} data-min={g.min} data-max={g.max} data-q1={g.q1} data-q3={g.q3} data-median={g.median}
        data-whisker-low={g.whiskerLow} data-whisker-high={g.whiskerHigh}>
        <rect x={L+i*band} y={T} width={band} height={H-B-T} fill="transparent"/>
        <g key={[g.min,g.max,g.q1,g.q3,g.median].join('|')} className="box-enter" stroke={painter(chart)(chart.y[0],0)} strokeWidth="2">
          <path d={`M${x(i)},${y(g.whiskerLow)}V${y(g.whiskerHigh)} M${x(i)-half/2},${y(g.whiskerLow)}h${half} M${x(i)-half/2},${y(g.whiskerHigh)}h${half}`}/>
          <rect x={x(i)-half} y={y(g.q3)} width={half*2} height={y(g.q1)-y(g.q3)} fill="var(--surface)"/>
          <line x1={x(i)-half} x2={x(i)+half} y1={y(g.median)} y2={y(g.median)} stroke="var(--chart-ink)" strokeWidth="3"/>
          {g.outliers.map((v,j)=><circle key={j} data-outlier={v} cx={x(i)} cy={y(v)} r={Math.min(3,half)} fill="var(--surface)"><title>{'이상값 '+number(v)}</title></circle>)}
        </g></g>)}
    </Frame>{active && <Tip x={x(at)} top={y(active.median)} title={label(active.group)}>{stats(active).map(([k,v])=>spanLine(k,v))}</Tip>}</div>}
    <figcaption><span>{chart.y[0]} · 상자 그림</span><small>{groups.length ? '수염은 1.5×IQR 안의 최솟값·최댓값 · 바깥 점은 이상값' : '수치 없음'}<RowCount result={result}/></small></figcaption>
  </figure>;
}

const labelWidth=text=>[...text].reduce((w,ch)=>w+(ch.codePointAt(0)>255 ? 13 : 8),0);
function fittedLabel(text, room=160) {
  let width=0, fitted='';
  for (const ch of text) {
    const next=ch.codePointAt(0)>255 ? 13 : 8;
    if (width+next>room) return fitted+'…';
    fitted+=ch; width+=next;
  }
  return text;
}

// The tooltip lives beside the scrolling SVG. Measure its actual label height
// and anchor it to the visible part of the selected row, including on keyboard scroll.
function HBarTip({viewport,at,left,series,row}) {
  const tip=useRef(null);
  useLayoutEffect(()=>{
    const scroll=viewport.current, popup=tip.current;
    const mark=scroll.querySelectorAll('[data-chart-mark]')[at];
    if (!mark) return;
    const parents=[];
    for (let el=scroll.parentElement;el;el=el.parentElement) {
      if (['auto','scroll','hidden','clip'].includes(getComputedStyle(el).overflowY)) parents.push(el);
    }
    const place=()=>{
      let top=0, bottom=window.innerHeight;
      for (const el of parents) {
        const r=el.getBoundingClientRect();
        top=Math.max(top,r.top+el.clientTop); bottom=Math.min(bottom,r.top+el.clientTop+el.clientHeight);
      }
      const area=scroll.getBoundingClientRect(), target=mark.getBoundingClientRect();
      const start=Math.max(top,area.top), end=Math.min(bottom,area.bottom);
      const first=Math.max(start,target.top), last=Math.min(end,target.bottom);
      popup.style.visibility=first<last ? 'visible' : 'hidden';
      const height=popup.getBoundingClientRect().height;
      // On a very short chart the bubble may extend outside the SVG, while
      // remaining within the enclosing workspace and the window.
      const fits=end-start>=height;
      const center=Math.max((fits?start:top)+height/2,Math.min((first+last)/2,(fits?end:bottom)-height/2));
      popup.style.top=(center-area.top)+'px';
    };
    place();
    const observer=new ResizeObserver(place);
    observer.observe(scroll); observer.observe(popup);
    document.addEventListener('scroll',place,true);
    window.addEventListener('resize',place);
    return ()=>{observer.disconnect();document.removeEventListener('scroll',place,true);window.removeEventListener('resize',place);};
  },[at,viewport,row]);
  return <Tip x={left} top={0} elementRef={tip} title={label(row.label)}>
    {series.map((s,j)=>spanLine(s,number(row.values[j])))}</Tip>;
}

function HBar({result,series,categories,paint}) {
  const viewport=useRef(null);
  const {label:write}=useLabels();
  const {ticks,fraction}=numericAxis(categories.flatMap(r=>r.values),true);
  // Long item names (model names, questions) get more room on the left, up to 300, before they are cut.
  const left=Math.min(300, Math.max(192, Math.max(...categories.map(g=>labelWidth(label(g.label))))+32)), right=44, x=v=>left+(W-left-right)*fraction(v), origin=x(0);
  const band=Math.max(32,series.length*10+12), height=T+categories.length*band+B;
  const [at,,clear,set,focus]=usePoint(categories.length,1);
  const showEnd=series.length===1 && categories.length<=12;
  const selected=categories[at];
  return <figure className="chart-card result-variant" data-chart-type="hbar">
    <div className="chart-plot"><div className="hbar-scroll" ref={viewport}><svg viewBox={`0 0 ${W} ${height}`} className="analysis-chart" role="group" aria-label="가로 막대">
      {ticks.map(t=><g key={t}><line x1={x(t)} x2={x(t)} y1={T} y2={height-B} stroke="var(--chart-grid)"/>
        <text x={x(t)} y={height-B+20} textAnchor="middle" fontSize="12">{axisLabel(t)}</text></g>)}
      {categories.map((g,i)=>{
        const name=label(g.label), top=T+i*band, barH=(band-12)/series.length;
        const endLabel=g.values[0]===null ? '' : write(g.values[0], series[0]), end=x(g.values[0]);
        const leftward=(g.values[0]<0 && end-left>endLabel.length*8+8) || W-end<endLabel.length*8+8;
        return <g key={i} {...keyEvents(i,set,clear,focus)} data-label={name}
          aria-label={name+' · '+series.map((s,j)=>s+' '+number(g.values[j])).join(' · ')}>
          <rect x="0" y={top} width={W} height={band} fill="transparent"/>
          <text x={left-12} y={top+band/2+4} textAnchor="end" fontSize="13">{fittedLabel(name, left-32)}<title>{name}</title></text>
          {series.map((s,j)=>{
            const v=g.values[j]; if (v===null) return null;
            const end=x(v);
            return <rect key={s+'|'+v} data-series={s} data-value={v} className={v<0?'hbar-enter negative':'hbar-enter'}
              x={Math.min(origin,end)} y={top+6+j*barH} width={Math.abs(end-origin)} height={barH} rx="2" fill={paint(s,j)}/>;
          })}
          {showEnd && g.values[0]!==null && <text className="bar-value" x={end+(leftward?-4:4)} textAnchor={leftward?'end':'start'} y={top+band/2+4} fontSize="12" style={{paintOrder:'stroke',stroke:'var(--surface)',strokeWidth:3}}>{endLabel}</text>}
        </g>;
      })}
    </svg></div>{selected && <HBarTip viewport={viewport} at={at} left={left} series={series} row={selected}/>}</div>
    <figcaption>{series.length>1 && <Legend series={series} paint={paint}/>}<small>{series.length===1 && series[0]+' · '}{categories.length}개 항목<RowCount result={result}/></small></figcaption>
  </figure>;
}

const statusLabel={empty:'값 없음',zero:'합 0',negative:'음수 포함'};
function Stacked100({result,series,categories,paint}) {
  const band=(W-L-R)/Math.max(1,categories.length), x=i=>L+(i+.5)*band, width=band*.68;
  const [at,move,clear,set,focus]=usePoint(categories.length,band,.5);
  const stacks=useMemo(()=>categories.map(row=>percentages(row.values)),[categories]);
  const y=p=>H-B-(H-T-B)*p/100;
  const current=categories[at], selected=stacks[at];
  return <figure className="chart-card result-variant" data-chart-type="stacked100">
    <div className="chart-plot"><Frame interactive ticks={[0,25,50,75,100]} y={y} x={x} labels={categories.map(g=>label(g.label))}
      formatTick={t=>t+'%'} caption="100% 누적 막대" onMove={move} onLeave={clear}>
      {categories.map((g,i)=>{
        const {shares,status}=stacks[i];
        let base=0;
        return <g key={i} {...keyEvents(i,set,clear,focus)} data-label={label(g.label)} data-status={status} aria-label={
          [label(g.label),statusLabel[status],...series.map((s,j)=>s+' '+number(g.values[j])+(shares[j]!=null?' ('+number(shares[j])+'%)':''))].filter(Boolean).join(' · ')}>
          <rect x={L+i*band} y={T} width={band} height={H-B-T} fill="transparent"/>
          <g key={shares.join('|')} className="rise">{shares.map((p,j)=>{
            if (p===null) return null;
            const bottom=base; base+=p;
            return <rect key={j} data-series={series[j]} data-value={g.values[j]} data-percent={p}
              x={x(i)-width/2} y={y(base)} width={width} height={Math.max(0,y(bottom)-y(base))} fill={paint(series[j],j)}/>;
          })}</g>
          {status!=='ok' && <text x={x(i)} y={y(0)-8} textAnchor="middle" fontSize="11">{statusLabel[status]}</text>}
        </g>;
      })}
      {at!==null && <Guide x={x(at)}/>}
    </Frame>{current && <Tip x={x(at)} top={H/2} title={label(current.label)}>{statusLabel[selected.status] && <span>{statusLabel[selected.status]}{selected.status==='zero' && selected.hasNegative ? ' · 음수 포함' : ''}</span>}
      {series.map((s,j)=>spanLine(s, number(current.values[j])+(selected.shares[j]!=null?' · '+Number(selected.shares[j].toFixed(2))+'%':'')))}</Tip>}</div>
    <figcaption><Legend series={series} paint={paint}/><small>{categories.length}개 항목<RowCount result={result}/></small></figcaption>
  </figure>;
}

// Donut: share of the whole for one value column. The legend beside it lists every
// slice with its value and share, so nothing depends on reading angles or colours.
// Slices sit side by side, so none uses the ink colour (white on dark, black on light).
const slice=i=>`var(--slice-${i%8+1})`;
function Donut({result,chart,categories}) {
  const {slices,total,skipped}=useMemo(()=>donutData(categories),[categories]);
  const tint=i=>chart.colors?.[label(slices[i].label)] ?? slice(i);
  const {label:write,full:whole}=useLabels();
  const [at,,clear,set,focus]=usePoint(slices.length,1);
  const cx=150, cy=H/2, outer=118, inner=72;
  let angle=-Math.PI/2;
  const arcs=slices.map(s=>{
    const sweep=Math.min(s.share/100*Math.PI*2, Math.PI*2-1e-4), a0=angle, a1=angle+sweep; angle=a1;
    const p=(r,a)=>[cx+r*Math.cos(a), cy+r*Math.sin(a)], big=sweep>Math.PI?1:0;
    const [x0,y0]=p(outer,a0),[x1,y1]=p(outer,a1),[x2,y2]=p(inner,a1),[x3,y3]=p(inner,a0);
    return `M${x0} ${y0}A${outer} ${outer} 0 ${big} 1 ${x1} ${y1}L${x2} ${y2}A${inner} ${inner} 0 ${big} 0 ${x3} ${y3}Z`;
  });
  const shown=slices[at];
  const pct=v=>(v>=10 ? v.toFixed(0) : v.toFixed(1))+'%';
  const notes=[skipped.zero&&`0 ${skipped.zero}개`,skipped.negative&&`음수 ${skipped.negative}개`,skipped.missing&&`빈 값 ${skipped.missing}개`].filter(Boolean);
  return <figure className="chart-card result-variant" data-chart-type="donut">
    {slices.length>0 ? <div className="donut-layout">
      <svg viewBox={`0 0 300 ${H}`} className="analysis-chart donut-svg" role="group" aria-label={`${chart.y[0]} 구성비 도넛`}>
        {arcs.map((d,i)=><path key={i} d={d} fill={tint(i)} stroke="var(--surface)" strokeWidth="2" opacity={at===null||at===i ? 1 : .45}
          {...keyEvents(i,set,clear,focus)} aria-label={`${label(slices[i].label)} · ${number(slices[i].value)} · ${pct(slices[i].share)}`}/>)}
        <text x={cx} y={cy-6} textAnchor="middle" fontSize="13" className="donut-center-label">{shown ? fittedLabel(label(shown.label)) : '합계'}</text>
        <text x={cx} y={cy+18} textAnchor="middle" fontSize="20" fontWeight="600" className="donut-center-value">{shown ? pct(shown.share) : write(total, chart.y[0])}</text>
      </svg>
      <ol className="donut-legend">{slices.map((s,i)=><li key={i} className={at===i ? 'is-active' : ''} onMouseEnter={()=>set(i)} onMouseLeave={clear}>
        <i style={{background:tint(i)}}/><span className="donut-name" title={label(s.label)}>{label(s.label)}</span>
        <span className="donut-value">{whole(s.value, chart.y[0])}</span><b>{pct(s.share)}</b></li>)}</ol>
    </div> : <p className="chart-empty">양수 값이 없어 구성비를 그릴 수 없습니다.</p>}
    <figcaption><span>{chart.y[0]} · {chart.x}별 구성비</span><small>{slices.length}개 조각 · 합계 {number(total)}{notes.length ? ' · 제외: '+notes.join(', ') : ''}<RowCount result={result}/></small></figcaption>
  </figure>;
}

// Heatmap: rows are the item column, columns are the series column. Every cell shows its
// number; the colour only adds the high/low reading. Text stays readable at any shade.
function Heatmap({result,chart,series,categories}) {
  const scale=useMemo(()=>heatScale(categories),[categories]);
  const {label:write}=useLabels();
  const cols=series.slice(0,24), rows=categories.slice(0,60);
  const shade=v=>{ const t=scale.at(v); return t===null ? 'transparent' : `color-mix(in srgb, ${chart.colors?.[chart.y[0]] ?? 'var(--heat)'} ${Math.round(8+t*47)}%, var(--surface))`; };
  return <figure className="chart-card result-variant" data-chart-type="heatmap">
    <div className="heatmap-scroll"><table className="heatmap" aria-label={`${chart.x} × ${chart.series} · ${chart.y[0]} 열 지도`}>
      <thead><tr><th scope="col" className="heatmap-corner">{chart.x} \ {chart.series}</th>{cols.map(c=><th key={c} scope="col" title={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}><th scope="row" title={label(r.label)}>{label(r.label)}</th>
        {cols.map((c,j)=>{ const v=r.values[j]; return <td key={j} style={{background:shade(v)}} title={`${label(r.label)} · ${c}: ${number(v)}`}>{v===null ? '—' : write(v, chart.y[0])}</td>; })}</tr>)}</tbody>
    </table></div>
    <figcaption><span className="heatmap-key">낮음 <i className="heatmap-ramp"/> 높음</span>
      <small>{chart.y[0]} · {scale.min===null ? '값 없음' : `${number(scale.min)} ~ ${number(scale.max)}`}{categories.length>rows.length ? ` · 앞 ${rows.length}행만` : ''}{series.length>cols.length ? ` · 앞 ${cols.length}열만` : ''}{categories.length>rows.length || series.length>cols.length ? ' · 색 범위는 전체 결과 기준' : ''}<RowCount result={result}/></small></figcaption>
  </figure>;
}

// Waterfall: each item adds to (green) or takes from (red) the running total; the last bar is the sum.
function Waterfall({result,chart,categories}) {
  const steps=useMemo(()=>waterfallData(categories),[categories]);
  const {label:write}=useLabels();
  const band=(W-L-R)/Math.max(1,steps.length), x=i=>L+band*(i+.5), w=Math.max(6,band*.6);
  const [at,move,clear,set,focus]=usePoint(steps.length,band,.5);
  const {ticks,y}=numericAxis(steps.flatMap(s=>[s.from,s.to]),true);
  const fill=s=>s.total ? 'var(--accent-line)' : s.delta>=0 ? 'var(--ok)' : 'var(--danger)';
  // Small numbers all get the same decimals (+1.90 next to +0.41, not +1.9) so the bars read as one set (2026-12-17).
  const big=Math.max(0,...steps.map(s=>Math.abs(s.total ? s.to : s.delta)).filter(Number.isFinite)), dp=big<10 ? 2 : big<100 ? 1 : null;
  const short=v=>dp===null ? write(v, chart.y[0]) : v.toLocaleString('ko-KR',{minimumFractionDigits:dp,maximumFractionDigits:dp}), signed=v=>(v>0?'+':'')+short(v);
  const p=steps[at];
  return <figure className="chart-card result-variant" data-chart-type="waterfall">
    {steps.length>0 && <div className="chart-plot"><Frame interactive ticks={ticks} formatTick={axisLabel} y={y} x={x} labels={steps.map(s=>label(s.label))}
      caption={`${chart.y[0]} 폭포 차트`} onMove={move} onLeave={clear}>
      <line x1={L} x2={W-R} y1={y(0)} y2={y(0)} stroke="var(--muted)"/>
      {steps.map((s,i)=><g key={i} {...keyEvents(i,set,clear,focus)} aria-label={`${label(s.label)} · ${s.total ? '합계 '+number(s.to) : '변화 '+(s.delta>0?'+':'')+number(s.delta)+' → 누적 '+number(s.to)}`}>
        <rect x={L+i*band} y={T} width={band} height={H-B-T} fill="transparent"/>
        <rect className="rise" x={x(i)-w/2} width={w} y={Math.min(y(s.from),y(s.to))} height={Math.max(1.5,Math.abs(y(s.to)-y(s.from)))} rx="2" fill={fill(s)}/>
        {!s.total && i<steps.length-2 && <line x1={x(i)+w/2} x2={x(i+1)-w/2} y1={y(s.to)} y2={y(s.to)} strokeDasharray="3 3" stroke="var(--chart-muted)"/>}
        {steps.length<=14 && <text x={x(i)} y={s.delta>=0 ? Math.min(y(s.from),y(s.to))-6 : Math.max(y(s.from),y(s.to))+14} textAnchor="middle" fontSize="12" className="bar-value">{s.total ? short(s.to) : signed(s.delta)}</text>}
      </g>)}
      {at!==null && <Guide x={x(at)}/>}
    </Frame>{p && <Tip x={x(at)} top={y(Math.max(p.from,p.to))} title={label(p.label)}>
      {p.total ? spanLine('합계',number(p.to)) : [spanLine('변화',(p.delta>0?'+':'')+number(p.delta)),spanLine('누적',number(p.to))]}</Tip>}</div>}
    <figcaption>{steps.some(s=>!s.total && s.delta>=0) && <span><i style={{background:'var(--ok)'}}/>늘어남</span>}{steps.some(s=>!s.total && s.delta<0) && <span><i style={{background:'var(--danger)'}}/>줄어듦</span>}<span><i style={{background:'var(--accent-line)'}}/>합계</span>
      <small>{chart.y[0]} · {chart.x} 순서대로 누적{steps.length ? '' : ' · 값 없음'}<RowCount result={result}/></small></figcaption>
  </figure>;
}

const CATEGORY_CHARTS=new Set(['hbar','stacked100','donut','heatmap','waterfall']);
export function ResultChartVariant({result,chart}) {
  const categories=useMemo(()=>CATEGORY_CHARTS.has(chart.type) ? categoryData(result,chart) : null,[result,chart]);
  if (chart.type==='histogram') return <Histogram result={result} chart={chart}/>;
  if (chart.type==='box') return <BoxChart result={result} chart={chart}/>;
  if (!categories?.categories.length) return null;
  if (chart.type==='donut') return <Donut result={result} chart={chart} categories={categories.categories}/>;
  if (chart.type==='heatmap') return <Heatmap result={result} chart={chart} {...categories}/>;
  if (chart.type==='waterfall') return <Waterfall result={result} chart={chart} categories={categories.categories}/>;
  return chart.type==='hbar' ? <HBar result={result} {...categories} paint={painter(chart)}/> : <Stacked100 result={result} {...categories} paint={painter(chart)}/>;
}
