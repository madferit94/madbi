import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { createClean, pipelineChecks } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The data pipeline window: GET counts rows, empty values and duplicate rows of the source and of every cell's table
// (on this Mac; nothing is changed). POST makes a cleaning cell from the source; later analyses read it.
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const {id} = await params; const checks = await pipelineChecks(id);
    return checks ? Response.json(checks, {headers:{'Cache-Control':'no-store'}}) : Response.json({error:'원본이 없습니다.'}, {status:404});
  } catch { return Response.json({error:'점검하지 못했습니다.'}, {status:500}); }
}
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const {id} = await params; const body = await request.json().catch(()=>null);
    return Response.json({run: await createClean(id, body ?? {})});
  } catch (error) { return Response.json({error: error?.user ? error.message : '정리 셀을 만들지 못했습니다.'}, {status: error?.user ? 422 : 500}); }
}
