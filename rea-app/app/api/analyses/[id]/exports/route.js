import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { saveDashboardHtml } from '../../../../../lib/analysis-export.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The window posts the dashboard snapshot; the user then saves it via a link.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null);
  const name = await saveDashboardHtml((await params).id, body?.html);
  return name ? Response.json({name}) : Response.json({error:'대시보드를 만들지 못했습니다.'}, {status:400});
}
