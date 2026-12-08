import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { codeHelp } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A question about the code in an editor. Returns {text, session}; nothing is run or saved.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  try { return Response.json(await codeHelp((await params).id, body), {headers:{'Cache-Control':'no-store'}}); }
  catch (error) { return Response.json({error: error.user ? error.message : '답을 받지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
