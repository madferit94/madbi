import { planFields, validPlan } from '../../../../../lib/local-forecast-plan.mjs';
import { readAnalysisSource } from '../../../../../lib/source-column-units.server.mjs';
import { records, optionalResultCell } from '../../../../../lib/time-series-records';
import { catalogVersion } from '../../../../../lib/catalog-version';
import { sources } from '../../../../../lib/sources';
import { connection } from '../../../../../lib/analyses';

async function requestStore() {
  const db = await connection();
  await db.run(`CREATE TABLE IF NOT EXISTS time_series_requests (
    id UUID PRIMARY KEY, analysis_id UUID NOT NULL REFERENCES analyses(id), source_id VARCHAR NOT NULL,
    delivery VARCHAR NOT NULL DEFAULT 'not_sent' CHECK (delivery = 'not_sent'),
    session_status VARCHAR NOT NULL DEFAULT 'disconnected' CHECK (session_status = 'disconnected'),
    engine_status VARCHAR NOT NULL DEFAULT 'not_run' CHECK (engine_status = 'not_run')
  )`);
  await db.run('ALTER TABLE time_series_requests ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ');
  await db.run('ALTER TABLE time_series_requests ADD COLUMN IF NOT EXISTS catalog_version VARCHAR');
  await db.run('ALTER TABLE time_series_requests ADD COLUMN IF NOT EXISTS result_cell_id UUID');
  for (const field of planFields) await db.run(`ALTER TABLE time_series_requests ADD COLUMN IF NOT EXISTS ${field} INTEGER`);
  return db;
}

export async function GET(request, { params }) {
  const { id } = await params;
  const db = await requestStore();
  const result = await db.runAndReadAll(records + ' ORDER BY r.recorded_at ASC NULLS FIRST, r.id ASC', [id]);
  return Response.json(result.getRowObjects().map(optionalResultCell), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request, { params }) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id))
    return Response.json({ code: 'invalid_request_id' }, { status: 400 });
  const db = await requestStore();
  const parent = await db.runAndReadAll('SELECT source_id FROM analyses WHERE id = try_cast(? AS UUID)', [id]);
  const sourceId = parent.getRowObjects()[0]?.source_id;
  const catalog = sources.find(item => item.id === sourceId);
  const version = catalog
    ? catalogVersion(catalog)
    : null;
  const hasCell = Object.hasOwn(body, 'result_cell_id');
  const cell = hasCell ? body.result_cell_id : null;
  const unmatched = () => Response.json({ code: 'request_row_unmatched' }, { status: 409 });
  if (hasCell && (typeof cell !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(cell) ||
      body.analysis_id !== id || body.source_id !== sourceId || !sourceId ||
      body.input_version !== (version ?? sourceId))) return unmatched();
  if (hasCell) {
    const current = await readAnalysisSource(db, id);
    if (current?.version !== body.input_version) return unmatched();
    if (!validPlan(body, current.source.columns.length)) return Response.json({ code: 'invalid_forecast_plan' }, { status: 400 });
    const tables = await db.runAndReadAll("SELECT 1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name='main' AND table_name='text_cells'");
    if (!tables.getRowObjects().length) return unmatched();
  }
  const cellCheck = hasCell ? "AND EXISTS (SELECT 1 FROM text_cells WHERE analysis_id=a.id AND id=?::UUID AND kind='text')" : '';
  await db.run(`INSERT INTO time_series_requests (id, analysis_id, source_id, recorded_at, catalog_version, result_cell_id, time_column_index, value_column_index, horizon)
    SELECT ?::UUID, a.id, a.source_id, current_timestamp, ?, ?::UUID, ?, ?, ? FROM analyses a WHERE a.id = try_cast(? AS UUID)
      AND a.source_id = ? AND (a.source_id = 'csv-' || a.id::VARCHAR OR ? IS NOT NULL) ${cellCheck}
    ON CONFLICT DO NOTHING`, [body.id, version, cell, ...planFields.map(k => hasCell ? body[k] : null), id, sourceId ?? null, version, ...(hasCell ? [cell] : [])]);
  const result = await db.runAndReadAll(records + ' AND r.id = ?::UUID', [id, body.id]);
  const [row] = result.getRowObjects();
  return row && row.result_cell_id === cell && (!hasCell || (row.input_version === body.input_version && planFields.every(k => row[k] === body[k])))
    ? Response.json(optionalResultCell(row)) : unmatched();
}
