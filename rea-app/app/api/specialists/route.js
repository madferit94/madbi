import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
import { listSpecialists, readSpecialist } from '../../../lib/specialists.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The specialists that can be chosen (built-in and custom). ?code=<id> returns a custom one's code to read.
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const id = new URL(request.url).searchParams.get('code');
  if (id) { const spec = await readSpecialist(id); return spec ? Response.json({id:spec.id, code:spec.code}, {headers:{'Cache-Control':'no-store'}}) : Response.json({error:'없는 전문 에이전트입니다.'}, {status:404}); }
  return Response.json(await listSpecialists(), {headers:{'Cache-Control':'no-store'}});
}
