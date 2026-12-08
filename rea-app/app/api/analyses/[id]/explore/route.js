import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { explore } from '../../../../../lib/analysis-agent.server.mjs';
import { startJob, track, finishJob } from '../../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Streams: status / questions / plan / executed / run … one run per explored question.
// Keeps going when the screen goes away (see lib/analysis-jobs.server.mjs).
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id} = await params;
  const body = await request.json().catch(()=>null) ?? {};
  const job = startJob(id, {kind:'explore', question:'자동 탐색', agent: body.agent, request: {model: body.model, effort: body.effort, count: body.count}});
  if (!job) return Response.json({error:'이 분석에서 이미 실행 중인 요청이 있습니다. 끝난 뒤 다시 시도해 주세요.'}, {status:409});
  const encoder = new TextEncoder();
  const stream = new ReadableStream({async start(controller) {
    const send = event => { try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch {} };
    const emit = event => { track(job, event); send(event); };
    emit.cancelled = () => job.cancelled;
    let failure = null;
    try { await explore(id, {agent: body.agent, model: body.model, effort: body.effort, count: body.count}, emit); send({type:'done'}); }
    catch (error) { failure = error.user ? error.message : '자동 탐색을 하지 못했습니다.'; send({type:'error', message: failure}); }
    finally { finishJob(id, job, failure); try { controller.close(); } catch {} }
  }});
  return new Response(stream, {headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'}});
}
