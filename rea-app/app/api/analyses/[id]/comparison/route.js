import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable, readRun } from '../../../../../lib/analysis-agent.server.mjs';
import { inspectRoundTable } from '../../../../../lib/analysis-engine.server.mjs';
import { analysisIdPattern } from '../../../../../lib/round-state.server.mjs';
import { currentRound, familySettings, readyFamily, requestError, updateFamily } from '../../../../../lib/round-family.server.mjs';
import { compareRound } from '../../../../../lib/round-comparison.server.mjs';
import { normalizeMetric, proposeMetric } from '../../../../../lib/round-metrics.server.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function fail(error) {
  const status = error.status ?? (error.user ? 422 : 500);
  if (status >= 500) console.error('Comparison:',error);
  return Response.json({error:status >= 500 ? '비교 자료를 처리하지 못했습니다. 다시 시도해 주세요.' : error.message,
    ...(error.duplicateRows ? {duplicateRows:error.duplicateRows} : {})},{status});
}
function allowed(request) {
  return isAllowedLocalRequest(request.method,request.headers.get('host'),request.headers.get('origin'));
}
async function source(id) {
  const table = await loadTable(id);
  if (!table) throw requestError('원본을 찾을 수 없습니다.',404);
  return table;
}
function pageValue(params,key,fallback) {
  if (!params.has(key)) return fallback;
  const text = params.get(key);
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || (key==='limit' && (n<1 || n>200)))
    throw requestError('페이지 범위를 확인해 주세요.',400);
  return n;
}
export async function GET(request,{params}) {
  if (!allowed(request)) return new Response(null,{status:403});
  try {
    const {current} = await currentRound((await params).id);
    const q = new URL(request.url).searchParams;
    if (q.get('view')==='settings') {
      const table = await source(current.id);
      return Response.json({...familySettings(current),columns:table.columns,current,rounds:readyFamily(current)});
    }
    const metricId = q.get('metricId');
    let group;
    if (metricId) {
      if (!analysisIdPattern.test(metricId)) throw requestError('지표 ID를 확인해 주세요.',400);
      try { group=JSON.parse(q.get('group') ?? '{}'); } catch { throw requestError('그룹 값을 확인해 주세요.',400); }
      if (!group || Array.isArray(group) || typeof group !== 'object') throw requestError('그룹 값을 확인해 주세요.',400);
    }
    if (q.get('view')==='evidence') {
      // One metric group as the chat sends it: its values, the affected-row count and the first rows.
      if (!metricId) throw requestError('지표를 선택해 주세요.',400);
      const result = await compareRound(current,{metricId,group,offset:0,metricOffset:0,limit:Math.min(pageValue(q,'limit',30),60)});
      if (!result.metric) throw requestError('이 그룹의 지표 값을 찾을 수 없습니다.',404);
      const previous = readyFamily(current).find(r=>r.id===current.parentId);
      return Response.json({previousRound:{id:current.parentId,number:previous?.number ?? null},currentRound:{id:current.id,number:current.number},
        metric:result.metric,filters:result.filters,numeratorFilters:result.numeratorFilters,rowTotal:result.rowTotal,rows:result.rows,
        keyColumns:result.keyColumns},{headers:{'Cache-Control':'no-store'}});
    }
    return Response.json(await compareRound(current,{metricId,group,offset:pageValue(q,'offset',0),
      metricOffset:pageValue(q,'metricOffset',0),limit:pageValue(q,'limit',50)}),{headers:{'Cache-Control':'no-store'}});
  } catch (error) { return fail(error); }
}
export async function POST(request,{params}) {
  if (!allowed(request)) return new Response(null,{status:403});
  try {
    const {current} = await currentRound((await params).id);
    const body = await request.json().catch(()=>null);
    const table = await source(current.id);
    if (!['keys','metric','remove','draft'].includes(body?.action)) throw requestError('요청을 확인해 주세요.',400);
    let saved;
    if (body.action==='keys') {
      const keys=body.keyColumns;
      if (!Array.isArray(keys) || !keys.length || keys.some(k=>!table.columns.includes(k)) || new Set(keys).size!==keys.length)
        throw requestError('원본에서 행을 식별할 열을 선택해 주세요.');
      const {duplicateRows}=await inspectRoundTable(table,keys);
      if (duplicateRows.length) throw Object.assign(requestError('이 열 조합에 중복 키가 있습니다.'),{duplicateRows});
      saved=updateFamily(current,s=>({...s,keyColumns:keys}));
    } else if (body.action==='remove') {
      saved=updateFamily(current,s=>{
        if (!s.metrics.some(m=>m.id===body.metricId)) throw requestError('지표를 찾을 수 없습니다.',404);
        return {...s,metrics:s.metrics.filter(m=>m.id!==body.metricId)};
      });
    } else {
      const {columns}=await inspectRoundTable(table);
      if (body.action==='draft') {
        const cell = await readRun(current.id,body.cellId);
        if (!cell || cell.kind==='note') throw requestError('분석 셀을 찾을 수 없습니다.',404);
        const metric = await proposeMetric({cell,columns,agent:body.agent,model:body.model,effort:body.effort});
        const {id: draftId, ...draft} = metric;
        return Response.json({metric:draft});
      }
      const metric=normalizeMetric(body.metric,columns);
      saved=updateFamily(current,s=>{
        if (!body.metric.id) return {...s,metrics:[...s.metrics,metric]};
        if (!s.metrics.some(m=>m.id===metric.id)) throw requestError('수정할 지표를 찾을 수 없습니다.',404);
        return {...s,metrics:s.metrics.map(m=>m.id===metric.id ? metric : m)};
      });
    }
    return Response.json({...saved,columns:table.columns});
  } catch (error) { return fail(error); }
}
