import { notebook } from '../../../../../../../lib/notebook';

async function pythonCell(params) {
  const { cellId } = await params;
  const book = await notebook(params);
  if (!book) return null;
  const result = await book.db.runAndReadAll(
    "SELECT content FROM text_cells WHERE analysis_id = ? AND id = try_cast(? AS UUID) AND kind = 'python'",
    [book.id, cellId],
  );
  const [cell] = result.getRowObjects();
  if (!cell) return null;
  await book.db.run(`CREATE TABLE IF NOT EXISTS python_help_requests (
    id UUID PRIMARY KEY, analysis_id UUID NOT NULL, cell_id UUID NOT NULL,
    prompt VARCHAR NOT NULL, status VARCHAR NOT NULL DEFAULT 'not_sent' CHECK (status = 'not_sent'),
    created_at TIMESTAMP NOT NULL DEFAULT current_timestamp
  )`);
  await book.db.run('ALTER TABLE python_help_requests ADD COLUMN IF NOT EXISTS draft_version VARCHAR');
  await book.db.run('ALTER TABLE python_help_requests ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ');
  await book.db.run('ALTER TABLE python_help_requests ADD COLUMN IF NOT EXISTS checked_fields VARCHAR');
  return { ...book, cellId, content: cell.content };
}

const fields = 'id::VARCHAR AS id, analysis_id::VARCHAR AS analysis_id, cell_id::VARCHAR AS cell_id, prompt, status, draft_version, checked_fields, checked_at::VARCHAR AS checked_at';

export async function GET(request, { params }) {
  const cell = await pythonCell(params);
  if (!cell) return new Response(null, { status: 404 });
  const rows = await cell.db.runAndReadAll(
    `SELECT ${fields} FROM python_help_requests WHERE analysis_id = ? AND cell_id = ? ORDER BY created_at, id`,
    [cell.id, cell.cellId],
  );
  return Response.json(rows.getRowObjects());
}

export async function POST(request, { params }) {
  const cell = await pythonCell(params);
  if (!cell) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id) ||
      typeof body.prompt !== 'string' || !body.prompt.trim()) return new Response(null, { status: 400 });
  const args = [body.id, cell.id, cell.cellId, body.prompt];
  if (cell.content.trim() && typeof body.expectedVersion === 'string' && /^[a-f0-9]{64}$/.test(body.expectedVersion)) {
    await cell.db.run(`INSERT INTO python_help_requests (id, analysis_id, cell_id, prompt, draft_version)
      SELECT ?::UUID, analysis_id, id, ?, sha256(content) FROM text_cells
      WHERE analysis_id = ? AND id = try_cast(? AS UUID) AND kind = 'python' AND content = ? AND sha256(content) = ?
      ON CONFLICT DO NOTHING`, [body.id, body.prompt, cell.id, cell.cellId, cell.content, body.expectedVersion]);
  }
  const result = await cell.db.runAndReadAll(
    `SELECT ${fields} FROM python_help_requests WHERE id = ? AND analysis_id = ? AND cell_id = ? AND prompt = ?`, args,
  );
  const [record] = result.getRowObjects();
  if (record) return Response.json(record);
  const collision = await cell.db.runAndReadAll('SELECT id FROM python_help_requests WHERE id = ?', [body.id]);
  return new Response(null, { status: collision.getRows().length ? 409 : 412 });
}

export async function PATCH(request, { params }) {
  const cell = await pythonCell(params);
  if (!cell) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !['check', 'withdraw'].includes(body.action))
    return new Response(null, { status: 400 });
  const scope = "id = try_cast(? AS UUID) AND analysis_id = ? AND cell_id = ? AND status = 'not_sent'";
  const ids = [body.id, cell.id, cell.cellId];
  let result;
  if (body.action === 'withdraw') {
    result = await cell.db.runAndReadAll(
      `UPDATE python_help_requests SET checked_at = NULL, checked_fields = NULL WHERE ${scope} RETURNING ${fields}`, ids);
  } else {
    if (![body.version, body.questionHash].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)))
      return new Response(null, { status: 400 });
    result = await cell.db.runAndReadAll(
      `UPDATE python_help_requests SET checked_at = coalesce(checked_at, current_timestamp), checked_fields = 'saved_draft,question'
       WHERE ${scope} AND draft_version = ? AND sha256(prompt) = ?
       AND EXISTS (SELECT 1 FROM text_cells WHERE analysis_id = ? AND id = ? AND kind = 'python' AND sha256(content) = ?)
       RETURNING ${fields}`, [...ids, body.version, body.questionHash, cell.id, cell.cellId, body.version]);
  }
  const [row] = result.getRowObjects();
  return row ? Response.json(row) : new Response(null, { status: 412 });
}
