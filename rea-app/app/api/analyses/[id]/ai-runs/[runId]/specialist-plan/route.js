import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { planSpecialist } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// {name: 'timestral' | 'anomaly' | 'stattest'} → the cell shows that specialist's approval card.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try { return Response.json(await planSpecialist(id, runId, body?.name)); }
  catch (error) { return Response.json({error: error.user ? error.message : '준비하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
