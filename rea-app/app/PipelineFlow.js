'use client';
// A pipeline as a picture: the source, then each step as a box joined by arrows, with how many rows came out of it.
// Shown above the first cell of the chain; ‘크게 보기’ opens the same flow in a window with each step's request and columns.
import {useRef} from 'react';

const CHARTS = {bar:'막대 차트', line:'선 차트', scatter:'점 차트', pie:'원 차트', area:'영역 차트', heatmap:'히트맵', histogram:'히스토그램', box:'상자 그림'};
const rowsOf = run => run.result ? (run.result.truncated && run.result.total ? run.result.total : run.result.rows.length) : null;
const made = run => run.chart?.type && run.chart.type !== 'none' ? (CHARTS[run.chart.type] ?? '차트') : run.result ? '표' : run.error ? '실패' : '';

export default function PipelineFlow({steps, numbers, sourceName, sourceRows, start, onOpen}) {
  const dialog = useRef(null);
  const total = steps[0].pipeline.total, missing = total - steps.length;
  const first = start ? {label:`셀 ${String(start.number).padStart(2,'0')}`, title:start.title, rows:start.rows} : {label:'원본', title:sourceName || '원본 표', rows:sourceRows};
  const flow = big => <ol className={'pipe-flow' + (big ? ' is-big' : '')}>
    <li className="pipe-node is-source"><small>{first.label}</small><b>{first.title}</b>
      {first.rows != null && <span>{first.rows.toLocaleString('ko-KR')}행</span>}</li>
    {steps.map(run=>{ const n = rowsOf(run), kind = made(run), last = run.pipeline.step === total;
      return <li key={run.id} className={'pipe-node' + (last ? ' is-last' : '') + (run.error ? ' is-failed' : '')}>
        <button type="button" onClick={()=>{ dialog.current?.close(); onOpen(run.id); }} title="이 셀로 가기">
          <small>{run.pipeline.step}단계 · 셀 {String(numbers[run.id]).padStart(2,'0')}</small><b>{run.title}</b>
          <span>{n != null ? n.toLocaleString('ko-KR') + '행' : ''}{n != null && kind ? ' · ' : ''}{kind}</span>
          {big && <em>{run.question}</em>}
          {big && run.result?.columns?.length > 0 && <i>열: {run.result.columns.slice(0, 6).join(', ')}{run.result.columns.length > 6 ? ` 외 ${run.result.columns.length - 6}개` : ''}</i>}
        </button></li>; })}
  </ol>;
  return <section className="pipe-card" aria-label="파이프라인 그림">
    <header><b>파이프라인</b><span>{steps[0].pipeline.goal}</span>
      <button type="button" className="small" onClick={()=>dialog.current?.showModal()}>크게 보기</button></header>
    {flow(false)}
    {missing > 0 && <small className="pipe-missing">{total}단계 가운데 {steps.length}단계만 남아 있습니다(멈췄거나 지운 단계가 있음).</small>}
    <dialog ref={dialog} className="pipe-dialog" aria-label="파이프라인 크게 보기" onClick={e=>{ if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <header><b>파이프라인</b><span>{steps[0].pipeline.goal}</span><button type="button" className="small" onClick={()=>dialog.current?.close()}>닫기</button></header>
      {flow(true)}
      <small className="pipe-missing">상자를 누르면 그 셀로 갑니다. 각 단계는 앞 단계의 결과 표를 받아서 계산합니다.</small>
    </dialog>
  </section>;
}
