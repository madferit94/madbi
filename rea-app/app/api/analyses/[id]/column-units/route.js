import { existingConnection } from '../../../../../lib/analyses.js';
import { readAnalysisSource, readColumnUnits } from '../../../../../lib/source-column-units.server.mjs';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function handle(request, params, write) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const body = write ? await request.json().catch(() => null) : null;
  const unit = typeof body?.unit === 'string' ? body.unit.trim() : '';
  if (write && (!unit || !Number.isSafeInteger(body?.value_column_index) || body.value_column_index < 0)) {
    return json({ error: '열과 단위를 확인해 주세요.' }, 400);
  }

  const db = await existingConnection();
  const current = await readAnalysisSource(db, id);
  if (!current) return json({ error: '원본을 확인할 수 없습니다.' }, 404);
  const { sourceId, version, source } = current;
  if (query.get('source_id') !== sourceId || query.get('input_version') !== version) {
    return json({ error: '원본 또는 입력판이 달라졌습니다. 분석을 다시 열어 주세요.' }, 409);
  }

  if (write) {
    const index = body.value_column_index;
    if (index >= source.columns.length) return json({ error: '원본에 없는 열입니다.' }, 400);
    await db.run(`CREATE TABLE IF NOT EXISTS source_column_units (
      source_id VARCHAR, input_version VARCHAR, value_column_index INTEGER, unit VARCHAR NOT NULL,
      PRIMARY KEY (source_id, input_version, value_column_index))`);
    await db.run(`INSERT INTO source_column_units VALUES (?, ?, ?, ?)
      ON CONFLICT (source_id, input_version, value_column_index) DO UPDATE SET unit = excluded.unit`,
      [sourceId, version, index, unit]);
    return json({ source_id: sourceId, input_version: version, value_column_index: index, unit });
  }
  return json(await readColumnUnits(db, sourceId, version));
}

export const GET = (request, { params }) => handle(request, params, false);
export const PUT = (request, { params }) => handle(request, params, true);
