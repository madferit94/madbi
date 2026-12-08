import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { explainCell, removeExplanation } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The agent explains this cell's code and result. The cell's code and result are not changed.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null) ?? {};
  try { return Response.json(await explainCell(id, runId, body)); }
  catch (error) { return Response.json({error: error.user ? error.message : '설명을 받지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
export async function DELETE(request, {params}) {
  if (!isAllowedLocalRequest('DELETE', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  try { return Response.json(await removeExplanation(id, runId)); }
  catch (error) { return Response.json({error: error.user ? error.message : '지우지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
