import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { analyze, listRuns } from '../../../../../lib/analysis-agent.server.mjs';
import { startJob, track, finishJob } from '../../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await listRuns((await params).id), {headers:{'Cache-Control':'no-store'}});
}
// Streams progress as NDJSON: status / plan / executed / run / error. The work
// continues if the screen goes away (see lib/analysis-jobs.server.mjs).
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id} = await params;
  const body = await request.json().catch(()=>null);
  const job = startJob(id, {kind:'analyze', question: body?.question, agent: body?.agent,
    request: {question: typeof body?.question === 'string' ? body.question.slice(0, 2000) : '', model: body?.model, effort: body?.effort, freshSession: Boolean(body?.freshSession)}});
  if (!job) return Response.json({error:'이 분석에서 이미 실행 중인 요청이 있습니다. 끝난 뒤 다시 시도해 주세요.'}, {status:409});
  const encoder = new TextEncoder();
  const stream = new ReadableStream({async start(controller) {
    const send = event => { try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch {} };
    const emit = event => { track(job, event); send(event); };
    emit.cancelled = () => job.cancelled;
    let failure = null;
    try { send({type:'run', run: await analyze(id, body ?? {}, emit)}); }
    catch (error) { failure = error.user ? error.message : '분석을 실행하지 못했습니다. (원인: ' + String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 160) + ')'; if (!error.user) console.error('analysis failed:', error); send({type:'error', message: failure}); }
    finally { finishJob(id, job, failure); try { controller.close(); } catch {} }
  }});
  return new Response(stream, {headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'}});
}
