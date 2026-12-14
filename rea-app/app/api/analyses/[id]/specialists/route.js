import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { runBuiltinSpecialist, runCustomSpecialist } from '../../../../../lib/analysis-agent.server.mjs';
import { startJob, track, finishJob } from '../../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Run a custom specialist on this analysis's source table; the result is saved as a new cell.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  // Built-in ids run on a cell made for them; anything else is a custom specialist folder.
  const builtin = ['timestral','anomaly','stattest','correlation','contribution','changepoint','regression'].includes(body.id);
  const {id} = await params;
  if (builtin) {
    try { return Response.json(await runBuiltinSpecialist(id, body), {headers:{'Cache-Control':'no-store'}}); }
    catch (error) { return Response.json({error: error.user ? error.message : '전문 에이전트를 실행하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
  }
  // A custom specialist runs as this analysis's job: ■ (DELETE …/ai-runs/active) marks it cancelled, and a cancelled run saves nothing.
  const job = startJob(id, {kind:'specialist', question: String(body.id ?? ''), agent: body.agent});
  if (!job) return Response.json({error:'이 분석에서 이미 실행 중인 요청이 있습니다. 끝난 뒤 다시 시도해 주세요.'}, {status:409});
  const emit = event => track(job, event);
  emit.cancelled = () => job.cancelled;
  let failure = null;
  try { return Response.json(await runCustomSpecialist(id, body, emit), {headers:{'Cache-Control':'no-store'}}); }
  catch (error) { failure = error.user ? error.message : '전문 에이전트를 실행하지 못했습니다.';
    return Response.json({error: failure, ...(job.cancelled ? {cancelled:true} : {})}, {status: job.cancelled ? 499 : error.user ? 422 : 500}); }
  finally { finishJob(id, job, job.cancelled ? null : failure); }
}
