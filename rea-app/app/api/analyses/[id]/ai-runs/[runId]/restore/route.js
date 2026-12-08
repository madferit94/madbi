import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { restoreRun } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Bring a deleted cell back from trash/.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const run = await restoreRun(id, runId);
  return run ? Response.json(run) : Response.json({error:'되돌릴 셀이 없습니다.'}, {status:404});
}
