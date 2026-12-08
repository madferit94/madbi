import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { loadTable, readFilters, saveFilters } from '../../../../../lib/analysis-agent.server.mjs';
import { distinctValues } from '../../../../../lib/analysis-engine.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const allowed = request => isAllowedLocalRequest(request.method, request.headers.get('host'), request.headers.get('origin'));
// GET            → {filters, columns}
// GET ?column=x  → that source column's values with row counts (unfiltered), for the choice list
// PUT [filters]  → saved filters (cells are recomputed by the caller through /ai-runs/recompute)
export async function GET(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  const {id} = await params;
  try {
    const table = await loadTable(id);
    if (!table) return Response.json({error:'원본이 없습니다.'}, {status:404});
    const column = new URL(request.url).searchParams.get('column');
    if (column !== null) {
      if (!table.columns.includes(column)) return Response.json({error:'원본에 없는 열입니다.'}, {status:400});
      return Response.json(await distinctValues(table, column), {headers:{'Cache-Control':'no-store'}});
    }
    return Response.json({filters:(await readFilters(id)).filter(f=>table.columns.includes(f.column)), columns:table.columns}, {headers:{'Cache-Control':'no-store'}});
  } catch { return Response.json({error:'필터 정보를 읽지 못했습니다.'}, {status:500}); }
}
export async function PUT(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  const saved = await saveFilters((await params).id, await request.json().catch(()=>null));
  return saved ? Response.json(saved) : Response.json({error:'필터의 열과 값을 확인해 주세요.'}, {status:400});
}
