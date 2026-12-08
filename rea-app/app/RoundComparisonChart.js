import {formatWith} from '../lib/number-format.mjs';
import {useEffect,useRef,useState} from 'react';

const shortNumber = {format:v=>formatWith(v,{maximumSignificantDigits:4})};
const metricKey = m => JSON.stringify([m.metricId,m.group ?? {}]);

function groupByUnit(metrics) {
  const groups=new Map();
  for (const m of metrics) {
    const key=m.kind==='sum' ? 'sum:'+(m.sumColumn ?? m.metricId) : m.kind;
    if (!groups.has(key)) {
      const label=m.kind==='ratio' ? '비율 (%)' : m.kind==='count' ? '건수 (행)' : '합계 · '+(m.sumColumn ?? m.label);
      groups.set(key,{key,kind:m.kind,label,rows:[]});
    }
    groups.get(key).rows.push(m);
  }
  return Array.from(groups.values());
}

function scaleFor({kind,rows},width) {
  if (kind==='ratio') {
    // Leave at least 36 CSS pixels per interval for the longest label ("100%") and a gap.
    const intervals=[4,2,1].find(n=>width>=36*n) ?? 0;
    const ticks=Array.from({length:intervals+1},(_,i)=>{
      const at=intervals ? 100*i/intervals : 0;
      return {at,label:at+'%'};
    });
    return {position:value=>value*100,ticks};
  }
  const values=rows.flatMap(m=>[m.before.value,m.after.value]).filter(v=>v!=null).map(Number).filter(Number.isFinite);
  const low=Math.min(0,...values);
  const high=Math.max(0,...values) || (low===0 ? 1 : 0);
  // Normalize first so large sums of opposite signs cannot overflow the scale's span.
  const magnitude=Math.max(Math.abs(low),Math.abs(high));
  const position=value=>100*(value/magnitude-low/magnitude)/(high/magnitude-low/magnitude);
  const mid=low<0 && high>0 ? 0 : low/2+high/2;
  const middle=kind==='count' ? Math.round(mid) : mid;
  const ticks=[...new Set([low,middle,high])].map(value=>({at:position(value),label:shortNumber.format(value)}));
  return {position,ticks};
}

function UnitChart({unit,previousRound,currentRound,onSelect,selected,groupLabel,formatValue,formatDelta,active,setActive}) {
  const axis=useRef(null);
  const [width,setWidth]=useState(0);
  useEffect(()=>{
    const el=axis.current;
    const update=()=>setWidth(el.clientWidth);
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const {position,ticks}=scaleFor(unit,width);
  return <figure className="cmp-dot-chart">
    <figcaption>{unit.label}</figcaption>
    <div className="cmp-dot-axis" aria-hidden="true">
      <div className="cmp-dot-scale" ref={axis}>{ticks.map(t=><span key={t.at} style={{left:t.at+'%'}}>{t.label}</span>)}</div>
      <span className="cmp-dot-delta">차이</span>
    </div>
    {unit.rows.map(m=>{
      const key=metricKey(m);
      const group=groupLabel(m.group);
      const chosen=selected && key===metricKey(selected);
      const points=[];
      for (const [side,round] of [['before',previousRound],['after',currentRound]]) {
        const stat=m[side];
        if (stat?.value!=null && Number.isFinite(Number(stat.value))) {
          points.push({side,round,stat,x:position(Number(stat.value))});
        }
      }
      // Close or identical values keep their true x coordinates in separate, touchable lanes.
      const close=points.length===2 && Math.abs(points[0].x-points[1].x)*width/100<28;
      const y=side=>close ? (side==='before'?12:36) : 24;
      const shown=key===active?.key && points.find(p=>p.side===active.side);
      function clearPoint(side,keepPinned) {
        setActive(old=>old?.key===key && old.side===side && !(keepPinned && old.pinned) ? null : old);
      }
      function preview(side) {
        setActive(old=>old?.key===key && old.side===side ? old : {key,side,pinned:false});
      }
      return <div className="cmp-dot-row" data-active={!!chosen} key={key} onClick={()=>onSelect(m)}>
        <button type="button" className="cmp-dot-label" aria-pressed={!!chosen}>{m.label}{group && <small>{group}</small>}</button>
        <div className="cmp-dot-plot">
          <svg aria-hidden="true" width="100%" height="48" className="cmp-dot-lines">
            {ticks.map(t=><line key={t.at} x1={t.at+'%'} x2={t.at+'%'} y1="0" y2="48" className="cmp-dot-grid"/>)}
            {points.length===2 && <line x1={points[0].x+'%'} x2={points[1].x+'%'} y1={y('before')} y2={y('after')} className="cmp-dot-connector"/>}
          </svg>
          {points.map(({side,round,stat,x})=><button type="button" key={side} data-side={side} className="cmp-dot-point"
            style={{left:x+'%',top:y(side)}} aria-label={[m.label,group,'회차 '+round,formatValue(stat,m.kind),m.kind==='ratio' && (stat.numerator+'/'+stat.denominator)].filter(Boolean).join(' · ')}
            onMouseEnter={()=>preview(side)} onMouseLeave={e=>{if(e.currentTarget!==document.activeElement) clearPoint(side,true);}}
            onFocus={()=>preview(side)} onBlur={()=>clearPoint(side,false)}
            onKeyDown={e=>{if (e.key==='Escape') clearPoint(side,false);}}
            onClick={e=>{e.stopPropagation();setActive({key,side,pinned:true});}}/>)}
          {shown && <div className={'chart-tip'+(shown.x>55?' is-left':'')} role="status" style={{left:shown.x+'%',top:y(shown.side)}}>
            <b>회차 {shown.round}</b><span>{m.label}<em>{formatValue(shown.stat,m.kind)}</em></span>
            {m.kind==='ratio' && <span>분자/분모<em>{shown.stat.numerator}/{shown.stat.denominator}</em></span>}
          </div>}
        </div>
        <span className="cmp-dot-delta">{formatDelta(m.difference,m.kind)}</span>
      </div>;
    })}
  </figure>;
}

export default function RoundComparisonChart({metrics,...props}) {
  const [active,setActive]=useState(null);
  return <div className="cmp-dot-charts" role="group" aria-label="두 점 연결 차트">
    <div className="cmp-dot-legend"><span>회차 {props.previousRound}</span><span>회차 {props.currentRound}</span></div>
    {groupByUnit(metrics).map(unit=><UnitChart key={unit.key} unit={unit} {...props} active={active} setActive={setActive}/>)}
  </div>;
}
