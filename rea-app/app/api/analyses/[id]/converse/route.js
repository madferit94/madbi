import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { converse } from '../../../../../lib/analysis-agent.server.mjs';
import { startJob, track, finishJob } from '../../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A request from the chat panel. Streams NDJSON: status / route / questions / plan / executed /
// run / skipped / summary, then done or error. Keeps going when the screen goes away.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id} = await params;
  const body = await request.json().catch(()=>null) ?? {};
  const job = startJob(id, {kind:'converse', question: body.question, agent: body.agent, request: {model: body.model, effort: body.effort}});
  if (!job) return Response.json({error:'이 분석에서 이미 실행 중인 요청이 있습니다. 끝난 뒤 다시 시도해 주세요.'}, {status:409});
  const encoder = new TextEncoder();
  const stream = new ReadableStream({async start(controller) {
    const send = event => { try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch {} };
    const emit = event => { track(job, event); send(event); };
    emit.cancelled = () => job.cancelled;
    let failure = null;
    try { await converse(id, {question: body.question, agent: body.agent, model: body.model, effort: body.effort, madeIds: body.madeIds, count: body.count, specialist: body.specialist, source: ['clean','raw'].includes(body.source) ? body.source : undefined, pipeline: body.pipeline === true,
      // the settings a specialist conversation has decided so far (the last turn asked for one more)
      pending: body.pending && typeof body.pending === 'object' ? {id: String(body.pending.id ?? ''), cell: typeof body.pending.cell === 'string' ? body.pending.cell : null, inputs: body.pending.inputs && typeof body.pending.inputs === 'object' ? body.pending.inputs : {}, ask: String(body.pending.ask ?? '').slice(0, 300), ready: body.pending.ready === true} : undefined,
      share: {sample: body.share?.sample !== false, wiki: body.share?.wiki !== false}}, emit); send({type:'done'}); }
    catch (error) { failure = error.user ? error.message : '분석을 실행하지 못했습니다. (원인: ' + String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 160) + ')'; if (!error.user) console.error('analysis failed:', error); send({type:'error', message: failure, cancelled: job.cancelled}); }
    finally { finishJob(id, job, failure); try { controller.close(); } catch {} }
  }});
  return new Response(stream, {headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'}});
}
