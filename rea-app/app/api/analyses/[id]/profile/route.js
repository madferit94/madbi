import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable } from '../../../../../lib/analysis-agent.server.mjs';
import { profileTable } from '../../../../../lib/analysis-engine.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Column summary of the whole source (large CSVs included), computed locally by DuckDB.
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const table = await loadTable((await params).id);
    if (!table) return Response.json({error:'원본이 없습니다.'}, {status:404});
    return Response.json({columns: await profileTable(table)}, {headers:{'Cache-Control':'no-store'}});
  } catch { return Response.json({error:'열 요약을 계산하지 못했습니다.'}, {status:500}); }
}
