import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { recomputeAll } from '../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try { return Response.json(await recomputeAll((await params).id)); }
  catch (error) { return Response.json({error: error.user ? error.message : '다시 계산하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
