import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { saveDashboard } from '../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function PUT(request, {params}) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null);
  return (await saveDashboard((await params).id, body?.ids)) ? Response.json({ok:true}) : Response.json({error:'형식 오류'}, {status:400});
}
