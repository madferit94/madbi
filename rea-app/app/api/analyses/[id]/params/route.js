import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { readParams, saveParams } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await readParams((await params).id), {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const saved = await saveParams((await params).id, await request.json().catch(()=>null));
  return saved ? Response.json(saved) : Response.json({error:'파라미터 이름(영문·숫자·_)과 값을 확인해 주세요.'}, {status:400});
}
