import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { changeTable, readTables, saveTables } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await readTables((await params).id), {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const saved = await saveTables((await params).id, await request.json().catch(()=>null));
  return saved ? Response.json(saved) : Response.json({error:'표 이름은 t_로 시작하는 영문 소문자·숫자·_ 이고, 다른 분석의 원본이어야 합니다.'}, {status:400});
}
export async function PATCH(request, {params}) {
  if (!isAllowedLocalRequest('PATCH', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const saved = await changeTable((await params).id, await request.json().catch(()=>null));
  return saved ? Response.json(saved) : Response.json({error:'표 이름·원본을 확인해 주세요. 추가 표는 서로 다른 이름으로 8개까지 붙일 수 있습니다.'}, {status:400});
}
