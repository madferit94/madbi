import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable } from '../../../../../lib/analysis-agent.server.mjs';
import { dataHealth } from '../../../../../lib/data-health.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// What the upload check found in this analysis's source (counted on this Mac; nothing is changed).
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const {id} = await params;
    const table = await loadTable(id);
    if (!table) return Response.json({error:'원본이 없습니다.'}, {status:404});
    return Response.json(await dataHealth(table, id), {headers:{'Cache-Control':'no-store'}});
  } catch { return Response.json({error:'점검하지 못했습니다.'}, {status:500}); }
}
