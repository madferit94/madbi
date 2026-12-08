import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { readPrefs, savePrefs } from '../../../../lib/agent-conversations.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await readPrefs(), {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(request) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const saved = await savePrefs(await request.json().catch(()=>null));
  return saved ? Response.json(saved) : Response.json({error:'형식 오류'}, {status:400});
}
