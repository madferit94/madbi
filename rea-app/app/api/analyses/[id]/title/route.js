import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { readTitle, saveTitle } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The name the user gave this analysis (the source file keeps its own name).
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json({title: await readTitle((await params).id)}, {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null);
  const saved = await saveTitle((await params).id, body?.title);
  return saved === null ? Response.json({error:'이름은 80자 이내로 적어 주세요.'}, {status:400}) : Response.json({title: saved});
}
