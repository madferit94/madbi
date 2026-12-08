import {connection, existingConnection} from '../../../../../../../lib/analyses.js';

export const runtime = 'nodejs';

function reply(data, status = 200) {
  return Response.json(data, {status, headers:{'Cache-Control':'no-store'}});
}

async function draftKey(context) {
  const {fileHash, sessionId, chartId} = await context.params;
  const validId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  if (!/^[0-9a-f]{64}$/.test(fileHash) || !validId.test(sessionId) || !validId.test(chartId)) return null;
  return [fileHash, sessionId, chartId];
}

export async function GET(request, context) {
  const key = await draftKey(context);
  if (!key) return reply(null, 400);
  try {
    const db = await existingConnection();
    const tables = await db.runAndReadAll("SELECT 1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name='main' AND table_name='workbook_filter_drafts'");
    if (!tables.getRowObjects().length) return reply(null);
    const rows = await db.runAndReadAll('SELECT column_name, input_value FROM main.workbook_filter_drafts WHERE file_hash=? AND session_id=? AND chart_id=?', key);
    const row = rows.getRowObjects()[0];
    return reply(row ? {column:row.column_name, value:row.input_value} : null);
  } catch (error) {
    return error.code === 'ENOENT' ? reply(null) : reply(null, 503);
  }
}

export async function PUT(request, context) {
  const key = await draftKey(context);
  if (!key) return reply(null, 400);
  let draft;
  try { draft = await request.json(); } catch { return reply(null, 400); }
  if (!draft || typeof draft.column !== 'string' || [...draft.column].length > 60 ||
      typeof draft.value !== 'string' || [...draft.value].length > 80 || (!draft.column && draft.value)) return reply(null, 400);
  try {
    const db = await connection();
    await db.run('CREATE TABLE IF NOT EXISTS main.workbook_filter_drafts (file_hash VARCHAR, session_id VARCHAR, chart_id VARCHAR, column_name VARCHAR NOT NULL, input_value VARCHAR NOT NULL, PRIMARY KEY(file_hash,session_id,chart_id))');
    await db.run('INSERT OR REPLACE INTO main.workbook_filter_drafts VALUES (?, ?, ?, ?, ?)', [...key, draft.column, draft.value]);
    return reply({saved:true});
  } catch { return reply(null, 503); }
}
