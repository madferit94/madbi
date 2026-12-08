import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable } from '../../../../../lib/analysis-agent.server.mjs';
import { selectAll } from '../../../../../lib/analysis-engine.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The last few rows of the source (for the folded preview of a large file) and its row count.
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const table = await loadTable((await params).id);
    if (!table) return Response.json({error:'원본이 없습니다.'}, {status:404});
    const total = Number((await selectAll(table, 'SELECT COUNT(*) FROM data')).rows[0][0]);
    const out = await selectAll(table, `SELECT * FROM data LIMIT 5 OFFSET ${Math.max(0, total - 5)}`);
    return Response.json({total, columns: out.columns, rows: out.rows.map(r => r.map(v => v === null || v === undefined ? '' : String(v)))}, {headers:{'Cache-Control':'no-store'}});
  } catch { return Response.json({error:'원본을 읽지 못했습니다.'}, {status:500}); }
}
