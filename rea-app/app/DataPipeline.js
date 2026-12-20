'use client';
// The data pipeline of one analysis as a picture: the source (and added tables) on the left, every cell to the right of
// what it was calculated from, joined by lines. Opened from the source card; a box opens its cell.
import {useEffect, useMemo, useRef, useState} from 'react';

const CHARTS = {bar:'막대 차트', line:'선 차트', scatter:'점 차트', pie:'원 차트', area:'영역 차트', heatmap:'히트맵', histogram:'히스토그램', box:'상자 그림'};
const W = 232, H = 118, GX = 76, GY = 20, STEP = 260;     // STEP: ms between one column appearing and the next

function build(runs, source, extras) {
  const cells = runs.map((run, i)=>({run, number:i + 1})).filter(c=>c.run.kind !== 'note');
  const byId = new Map(cells.map(c=>[c.run.id, c]));
  const nodes = [{key:'source', kind:'source', label:'원본', title:source.name, meta:source.rows != null ? source.rows.toLocaleString('ko-KR') + '행 · 열 ' + source.columns + '개' : ''},
    ...extras.map(t=>({key:'t:' + t.alias, kind:'source', label:'추가 표 · ' + t.alias, title:t.name, meta:''}))];
  const depth = new Map(nodes.map(n=>[n.key, 0])), edges = [], info = new Map();
  // What each cell read, by id — also when the cell it read now sits below it in the list.
  for (const c of cells) {
    const run = c.run, code = (run.steps ?? []).map(s=>s.code).join('\n');
    const refs = Object.values(run.cellRefs ?? {}), from = run.specialistResult?.from?.id ?? run.rerunSpecialist?.cell;
    if (from) refs.push(from);
    const parents = new Set(refs.filter(id=>byId.has(id) && id !== run.id));
    const tables = extras.filter(t=>new RegExp('\\b' + t.alias + '\\b').test(code)).map(t=>'t:' + t.alias);
    // A cell that reads only earlier cells gets no line from the source; a cell that reads nothing else starts from it.
    const keys = [...tables, ...parents], lost = refs.some(id=>!byId.has(id));
    if ((!keys.length && !lost) || (/\bdata\b/.test(code) && !run.pipeline?.from)) keys.unshift('source');
    info.set(run.id, {keys, lost});
  }
  const deep = (key, path = new Set()) => { if (depth.has(key)) return depth.get(key); if (path.has(key)) return 0;
    path.add(key); const d = 1 + Math.max(0, ...(info.get(key)?.keys ?? []).map(k=>deep(k, path))); path.delete(key); depth.set(key, d); return d; };
  for (const c of cells) {
    const run = c.run, {keys, lost} = info.get(run.id);
    deep(run.id);
    for (const k of keys) edges.push([k, run.id]);
    const rows = run.result ? (run.result.truncated && run.result.total ? run.result.total : run.result.rows.length) : null;
    // Failed: code that gave no table, or a specialist that could not run on this file.
    const failed = !run.result && Boolean(run.error || run.specialistError || run.steps?.length || run.rerunSpecialist);
    const made = failed ? '실행 실패' : run.custom || run.specialistResult ? (run.specialistResult?.name?.split(' · ')[0] ?? '전문 에이전트')
      : run.chart?.type && run.chart.type !== 'none' ? (CHARTS[run.chart.type] ?? '차트') : run.result ? '표' : '';
    nodes.push({key:run.id, kind:'cell', id:run.id, clean:Boolean(run.clean), parents:keys, rows, label:(run.clean ? '정리 · ' : '') + '셀 ' + String(c.number).padStart(2,'0') + (run.pipeline ? ` · 파이프라인 ${run.pipeline.step}/${run.pipeline.total}` : ''),
      title:run.title, meta:[rows != null ? rows.toLocaleString('ko-KR') + '행' : '', made, lost ? '읽던 셀이 없음' : '', run.readsRaw === 'unasked' ? '정리본 아닌 원본 사용' : ''].filter(Boolean).join(' · '), failed, warn:lost || run.readsRaw === 'unasked'});
  }
  const used = new Set(edges.map(e=>e[0])), cols = [];
  for (const n of nodes) { const d = depth.get(n.key); n.depth = d; (cols[d] ??= []).push(n); n.end = n.kind === 'cell' && !used.has(n.key); }
  const tall = Math.max(...cols.map(c=>c.length));
  cols.forEach((col, d)=>col.forEach((n, i)=>{ n.x = d * (W + GX); n.y = i * (H + GY) + (tall <= 4 ? (tall - col.length) * (H + GY) / 2 : 0); }));      // a tall picture starts every column at the top, so the source is in view when the window opens
  const at = new Map(nodes.map(n=>[n.key, n]));
  return {nodes, cols, edges:edges.map(([a, b])=>[at.get(a), at.get(b)]), width:cols.length * (W + GX) - GX, height:tall * (H + GY) - GY};
}
// A line to the next column is one curve. A line that skips columns runs through the free space between boxes,
// so it never passes behind a box it does not belong to (which would look like that box read it).
function route(a, b, cols) {
  const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2;
  if (b.depth - a.depth <= 1) { const m = (x1 + x2) / 2; return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2 - 7},${y2}`; }
  const between = cols.slice(a.depth + 1, b.depth).flat().filter(Boolean);
  const free = y => between.every(n=>y < n.y - 3 || y > n.y + H + 3);
  const tries = [y1, y2, ...between.flatMap(n=>[n.y - GY / 2, n.y + H + GY / 2])].filter(free);
  const cost = y => Math.abs(y - y1) + Math.abs(y - y2);
  const yc = tries.reduce((best, y)=>cost(y) < cost(best) ? y : best, tries[0] ?? -GY / 2);
  const g1 = x1 + GX, g2 = x2 - GX, h = GX / 2;
  return `M${x1},${y1} C${x1 + h},${y1} ${x1 + h},${yc} ${g1},${yc} L${g2},${yc} C${g2 + h},${yc} ${g2 + h},${y2} ${x2 - 7},${y2}`;
}

const num = n => Number(n).toLocaleString('ko-KR');
// What the check found in one table, as one short line: empty values, duplicate rows, and whether rows grew.
function checkLine(c, before) {
  if (!c) return null;
  const bad = [c.nulls > 0 && `빈 값 ${num(c.nulls)}`, c.duplicates > 0 && `중복 ${num(c.duplicates)}행`].filter(Boolean);
  const grew = before != null && c.rows > before;
  return {ok: !bad.length && !grew, text: (grew ? '행이 늘어남 · ' : '') + (bad.length ? bad.join(' · ') : '빈 값·중복 없음') + (c.partial ? ` (앞 ${num(c.partial)}행 기준)` : '')};
}

export default function DataPipeline({analysisId, runs, source, extras, onOpen, onClose, onMade}) {
  const dialog = useRef(null), view = useRef(null);
  const [fit,setFit] = useState(false), [scale,setScale] = useState(1);
  const [checks,setChecks] = useState(null), [form,setForm] = useState(null), [busy,setBusy] = useState(false), [error,setError] = useState('');
  useEffect(()=>{ dialog.current?.showModal(); },[]);
  useEffect(()=>{ let live = true; fetch(`/api/analyses/${analysisId}/pipeline`).then(r=>r.ok ? r.json() : null).then(c=>{ if (live && c?.source) setChecks(c); }).catch(()=>{});
    return ()=>{ live = false; }; },[analysisId, runs.length]);
  const g = useMemo(()=>build(runs, source, extras),[runs, source, extras]);
  // ‘한눈에 보기’: the whole picture shrunk to fit the window (to see the shape); back to full size to read it.
  useEffect(()=>{ const box = view.current; if (!box) return; const measure = ()=>setScale(Math.min(1, (box.clientWidth - 40) / g.width, (box.clientHeight - 40) / g.height));
    measure(); window.addEventListener('resize', measure); return ()=>window.removeEventListener('resize', measure); },[g.width, g.height, form]);
  const zoom = fit ? scale : 1;
  const cells = g.nodes.filter(n=>n.kind === 'cell').length, hasClean = g.nodes.some(n=>n.clean);
  const src = checks?.source;
  const rowsOf = key => key === 'source' ? src?.rows ?? source.rows : checks?.cells[key]?.rows ?? g.nodes.find(n=>n.key === key)?.rows ?? null;
  async function makeClean() {
    setBusy(true); setError('');
    try { const res = await fetch(`/api/analyses/${analysisId}/pipeline`,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(form)});
      const body = await res.json().catch(()=>null);
      if (!res.ok || !body?.run) throw Error(body?.error || '정리 셀을 만들지 못했습니다.');
      setForm(null); onMade(body.run);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const sourceCheck = src ? checkLine({nulls:src.nulls, duplicates:src.duplicates ?? 0}, null) : null;
  return <dialog ref={dialog} className="data-pipe" aria-label="데이터 파이프라인" onClose={onClose} onClick={e=>{ if (e.target === e.currentTarget) e.currentTarget.close(); }}>
    <header><b>데이터 파이프라인</b><span>{source.name} · 셀 {cells}개 · 왼쪽에서 오른쪽으로 계산이 이어집니다</span>
      {!form && <button type="button" className="small" onClick={()=>setForm({dedupe:Boolean(src?.duplicates), sparse:false, trim:true, emptyColumns:Boolean(src?.emptyColumns), codes:Boolean(src?.codes?.length)})}>{hasClean ? '정리 단계 다시 만들기' : '정리 단계 만들기'}</button>}
      {(scale < 1 || fit) && <button type="button" className="small" aria-pressed={fit} onClick={()=>setFit(f=>!f)}>{fit ? '원래 크기로' : '한눈에 보기'}</button>}
      <button type="button" className="small" onClick={()=>dialog.current?.close()}>닫기</button></header>
    {form && <form className="data-pipe-clean" onSubmit={e=>{ e.preventDefault(); makeClean(); }}>
      <b>정리 단계</b><small>원본을 한 번 정리해 ‘정리한 데이터’ 셀로 만들어 둡니다. 이 뒤에 하는 분석은 원본 대신 그 셀을 읽습니다. 원본 파일은 바뀌지 않습니다.</small>
      <label><input type="checkbox" checked={form.dedupe} onChange={e=>setForm({...form, dedupe:e.target.checked})}/> 완전히 같은 행은 하나만 남기기{src?.duplicates != null && <em> · 지금 {num(src.duplicates)}행 중복</em>}</label>
      <label><input type="checkbox" checked={form.sparse} onChange={e=>setForm({...form, sparse:e.target.checked})}/> 값이 절반 이상 빈 행 빼기{src?.sparse != null && <em> · 지금 {num(src.sparse)}행</em>}</label>
      <label><input type="checkbox" checked={form.trim} onChange={e=>setForm({...form, trim:e.target.checked})}/> 글자 앞뒤 공백 지우기(빈 글자는 빈 값으로)</label>
      <label><input type="checkbox" checked={form.emptyColumns} onChange={e=>setForm({...form, emptyColumns:e.target.checked})}/> 전부 빈 열 빼기{src && <em> · 지금 {src.emptyColumns}개</em>}</label>
      {src?.codes?.length > 0 && <label><input type="checkbox" checked={Boolean(form.codes)} onChange={e=>setForm({...form, codes:e.target.checked})}/> 빈 값 대신 쓴 숫자를 빈 값으로 바꾸기<em> · 지금 {src.codes.map(c=>`${c.code}(${c.columns}개 열, ${num(c.rows)}번)`).join(', ')}</em></label>}
      <small>같은 행이 실제로 여러 번 있을 수 있는 자료(같은 측정값이 반복되는 기록 등)라면 중복을 빼지 마세요.</small>
      {error && <p className="error" role="alert">{error}</p>}
      <span><button type="submit" className="small primary" disabled={busy || !(form.dedupe || form.sparse || form.trim || form.emptyColumns || form.codes)}>{busy ? '만드는 중…' : '정리 셀 만들기'}</button>
        <button type="button" className="small" disabled={busy} onClick={()=>{ setForm(null); setError(''); }}>취소</button></span>
    </form>}
    <div className="data-pipe-scroll" ref={view}><div style={{width:g.width * zoom + 28, height:g.height * zoom + 28}}><div className="data-pipe-canvas" style={{width:g.width, height:g.height, transform:zoom < 1 ? `scale(${zoom})` : undefined, transformOrigin:'0 0'}}>
      <svg width={g.width} height={g.height} aria-hidden="true">
        {g.edges.map(([a, b], i)=>{ const x2 = b.x, y2 = b.y + H / 2, path = route(a, b, g.cols);
          const at = (b.depth - 1) * STEP + 180;
          return <g key={a.key + '>' + b.key} style={{'--at':at + 'ms'}}><path className="pipe-line" pathLength="1" d={path}/><path className="pipe-run" pathLength="1" d={path}/>
            <polygon points={`${x2},${y2} ${x2 - 8},${y2 - 4.5} ${x2 - 8},${y2 + 4.5}`}/></g>; })}
      </svg>
      {g.nodes.map(n=>{ const style = {left:n.x, top:n.y, width:W, height:H, '--at':n.depth * STEP + 'ms'};
        if (n.kind === 'source') return <div key={n.key} className="data-pipe-node is-source" style={style}><small>{n.label}</small><b>{n.title}</b><span>{n.key === 'source' && src ? `${num(src.rows)}행 · 열 ${src.columns}개` : n.meta}</span>
          {n.key === 'source' && sourceCheck && <i className={sourceCheck.ok ? 'is-ok' : 'is-warn'}>{sourceCheck.text}</i>}</div>;
        const c = checks?.cells[n.id], one = n.parents.length === 1 ? rowsOf(n.parents[0]) : null, line = checkLine(c, n.parents.length === 1 && !n.parents[0].startsWith('t:') ? one : null);
        return <button key={n.key} type="button" className={'data-pipe-node' + (n.end ? ' is-end' : '') + (n.failed ? ' is-failed' : '') + (n.clean ? ' is-clean' : '')} style={style}
          title="이 셀로 가기" onClick={()=>{ dialog.current?.close(); onOpen(n.id); }}><small>{n.label}</small><b>{n.title}</b>
          <span>{one != null && c ? `${num(one)} → ` : ''}{n.meta}</span>{n.failed || n.warn ? <i className="is-warn">{n.failed ? '이 셀을 열어 이유를 확인해 주세요' : '확인이 필요합니다'}</i> : line && <i className={line.ok ? 'is-ok' : 'is-warn'}>{line.text}</i>}</button>; })}
    </div></div></div>
    {cells === 0 && <small className="pipe-missing">아직 셀이 없습니다. 분석을 하나 만들면 원본에서 어떻게 이어지는지 여기에 그려집니다.</small>}
    <small className="pipe-missing">상자를 누르면 그 셀로 갑니다. 선은 “이 셀이 무엇을 읽어서 계산했는지”, 숫자는 “들어온 행 → 나온 행”입니다. 초록 글은 빈 값과 중복이 없다는 뜻이고, 주황 글은 확인이 필요한 점입니다(빈 값이 있다고 틀린 것은 아닙니다). 굵은 테두리는 다른 셀이 이어 쓰지 않은 마지막 결과입니다.</small>
  </dialog>;
}
