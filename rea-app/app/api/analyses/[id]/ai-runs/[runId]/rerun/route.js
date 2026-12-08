import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { rerun } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null);
  try {
    const run = await rerun(id, runId, body?.steps);
    return Response.json(run, {headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    return Response.json({error: error.user ? error.message : '실행하지 못했습니다.'}, {status: error.user ? 422 : 500});
  }
}
