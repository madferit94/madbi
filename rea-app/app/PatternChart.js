'use client';
import {formatWith} from '../lib/number-format.mjs';
import {ResultChart} from './AnalysisChart';

export const patternNames = {changepoint:'변화점 탐지',regression:'요인 분석 · 단순회귀'};
const fmt = v => v == null ? '정의되지 않음' : formatWith(Number(v),{maximumSignificantDigits:6});
export default function PatternChart({result:r}) {
  if (r.kind==='changepoint') return <figure><figcaption>{r.date ? `변화 후보 ${r.date} · 평균 ${fmt(r.before)} → ${fmt(r.after)}` : '평균 수준의 변화 후보 없음'} · 관측 {r.n}일 · 제외 {r.excluded}행</figcaption>
    <ResultChart result={{columns:['관측일','일별 합계','구간 평균'],rows:r.points}} chart={{type:'line',x:'관측일',y:['일별 합계','구간 평균']}}/></figure>;
  const xs=r.points.map(p=>p[0]), ys=r.points.map(p=>p[1]);
  const min=Math.min(...xs),max=Math.max(...xs);
  const fit=x=>r.intercept+r.slope*x;
  const low=Math.min(...ys,fit(min),fit(max)),high=Math.max(...ys,fit(min),fit(max));
  const X=x=>24+552*(x-min)/(max-min || 1), Y=y=>180-160*(y-low)/(high-low || 1);
  return <figure><figcaption>{r.valueColumn} = {fmt(r.intercept)} + ({fmt(r.slope)} × {r.inputColumn}) · R² {fmt(r.r2)} · 유효 {r.n}행 · 제외 {r.excluded}행</figcaption>
    <svg viewBox="0 0 600 210" role="img" aria-label="관측값과 회귀 직선"><path d="M24 12V180H580" fill="none" stroke="var(--border-strong)"/>
      {r.points.map(([x,y],i)=><circle key={i} cx={X(x)} cy={Y(y)} r="3.5" fill="var(--chart-muted)"><title>{fmt(x)} · {fmt(y)}</title></circle>)}
      <line x1={X(min)} x2={X(max)} y1={Y(fit(min))} y2={Y(fit(max))} stroke="var(--accent)" strokeWidth="2"/>
      <text x="24" y="202" fill="currentColor">{fmt(min)}</text><text x="576" y="202" textAnchor="end" fill="currentColor">{fmt(max)}</text></svg>
    <small>가로 {r.inputColumn} · 세로 {r.valueColumn} · {r.n>100 ? '점은 설명 변수 순으로 나눈 100개 구간의 평균' : '점은 개별 관측값'}</small></figure>;
}
