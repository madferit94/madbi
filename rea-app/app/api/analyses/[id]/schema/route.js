import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable } from '../../../../../lib/analysis-agent.server.mjs';
import { describeTable } from '../../../../../lib/analysis-engine.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Column names, types, row count and a few rows — what the chat panel may send.
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const table = await loadTable((await params).id);
    if (!table) return Response.json({error:'원본이 없습니다.'}, {status:404});
    const d = await describeTable(table);
    return Response.json({name: table.name, rowCount: d.rowCount, columns: d.columns, sample: {columns: d.sample.columns, rows: d.sample.rows.slice(0, 5)}},
      {headers:{'Cache-Control':'no-store'}});
  } catch { return Response.json({error:'원본을 읽지 못했습니다.'}, {status:500}); }
}
