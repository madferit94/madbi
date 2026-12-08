import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { deleteRun, renameRun } from '../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function PATCH(request, {params}) {
  if (!isAllowedLocalRequest('PATCH', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const run = await renameRun(id, runId, (await request.json().catch(()=>null))?.title);
  return run ? Response.json(run) : Response.json({error:'제목은 1~120자로 적어 주세요.'}, {status:400});
}
export async function DELETE(request, {params}) {
  if (!isAllowedLocalRequest('DELETE', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  return (await deleteRun(id, runId)) ? Response.json({ok:true}) : Response.json({error:'형식 오류'}, {status:400});
}
