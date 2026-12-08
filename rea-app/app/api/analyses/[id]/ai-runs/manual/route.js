import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { createManual } from '../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A cell whose code the user wrote (SQL or Python); no agent is called.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  try { return Response.json(await createManual((await params).id, {language: body.language, code: body.code, agent: body.agent})); }
  catch (error) { return Response.json({error: error.user ? error.message : '실행하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
