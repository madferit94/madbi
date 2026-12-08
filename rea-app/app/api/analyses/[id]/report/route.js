import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { readReport, reviewReport, writeReport } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await readReport((await params).id), {headers:{'Cache-Control':'no-store'}});
}
// The selected agent writes a report over the whole notebook (one fresh turn).
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  try {
    const id = (await params).id, options = {agent: body.agent, model: body.model, effort: body.effort};
    return Response.json(await (body.action === 'review' ? reviewReport(id, options) : writeReport(id, options)));
  }
  catch (error) { return Response.json({error: error.user ? error.message : '보고서를 쓰거나 검토하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
