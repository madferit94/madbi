import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { saveTableView } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// How the cell's result table is shown (pivot, calculated columns, formatting). No agent call.
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try { return Response.json(await saveTableView(id, runId, body?.view)); }
  catch (error) { return Response.json({error: error.user ? error.message : '저장하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
