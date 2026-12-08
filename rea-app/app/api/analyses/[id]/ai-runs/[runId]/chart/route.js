import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { saveChart, saveSpecialistColors } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The chart type and columns chosen on screen (no agent call).
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  // {specialistChart: n, colors} recolours the n-th chart of a specialist result; {chart} replaces the cell's own chart.
  try { return Response.json(body && 'specialistChart' in body ? await saveSpecialistColors(id, runId, body.specialistChart, body.colors) : await saveChart(id, runId, body?.chart)); }
  catch (error) { return Response.json({error: error.user ? error.message : '저장하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
