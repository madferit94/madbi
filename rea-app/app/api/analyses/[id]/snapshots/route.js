import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { createSnapshot, deleteSnapshot, listSnapshots, restoreSnapshot } from '../../../../../lib/analysis-snapshots.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const allowed = request => isAllowedLocalRequest(request.method, request.headers.get('host'), request.headers.get('origin'));
const fail = error => Response.json({error: error.user ? error.message : '버전 작업을 하지 못했습니다.'}, {status: error.user ? 422 : 500});
// GET → saved versions, newest first. POST {action:'create', name} | {action:'restore', snapshotId} | {action:'delete', snapshotId}
export async function GET(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  return Response.json(await listSnapshots((await params).id), {headers:{'Cache-Control':'no-store'}});
}
export async function POST(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  const id = (await params).id;
  const body = await request.json().catch(()=>null) ?? {};
  try {
    if (body.action === 'create') return Response.json(await createSnapshot(id, {name: body.name}));
    if (body.action === 'restore') return Response.json(await restoreSnapshot(id, body.snapshotId));
    if (body.action === 'delete') return Response.json({ok: await deleteSnapshot(id, body.snapshotId)});
    return Response.json({error:'요청을 확인해 주세요.'}, {status:400});
  } catch (error) { return fail(error); }
}
