import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { runBuiltinSpecialist, runCustomSpecialist } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Run a custom specialist on this analysis's source table; the result is saved as a new cell.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  // Built-in ids run on a cell made for them; anything else is a custom specialist folder.
  const builtin = ['timestral','anomaly','stattest','correlation','contribution','changepoint','regression'].includes(body.id);
  try { return Response.json(await (builtin ? runBuiltinSpecialist : runCustomSpecialist)((await params).id, body), {headers:{'Cache-Control':'no-store'}}); }
  catch (error) { return Response.json({error: error.user ? error.message : '전문 에이전트를 실행하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
