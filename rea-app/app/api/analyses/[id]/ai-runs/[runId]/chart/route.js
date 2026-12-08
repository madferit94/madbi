import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { saveChart } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The chart type and columns chosen on screen (no agent call).
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try { return Response.json(await saveChart(id, runId, body?.chart)); }
  catch (error) { return Response.json({error: error.user ? error.message : '저장하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
