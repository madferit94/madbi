import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { resolveRevision } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// {action: 'apply' | 'discard' | 'undo'}
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try { return Response.json(await resolveRevision(id, runId, body?.action)); }
  catch (error) { return Response.json({error: error.user ? error.message : '처리하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
