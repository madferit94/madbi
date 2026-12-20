import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { explainCustomSpecialist } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Write (again) the plain-words explanation of a custom specialist cell for the numbers it shows now.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try {
    return Response.json(await explainCustomSpecialist(id, runId, {agent: body?.agent, model: body?.model, effort: body?.effort}), {headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    return Response.json({error: error.user ? error.message : '설명을 쓰지 못했습니다.'}, {status: error.user ? 422 : 500});
  }
}
