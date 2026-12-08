import { notebookCells, saveConfiguredCell } from '../../../../../lib/chart-cells';
import { notebook } from '../../../../../lib/notebook';

export async function GET(request, { params }) {
  const book = await notebook(params);
  if (!book) return new Response(null, { status: 404 });
  const result = await book.db.runAndReadAll('SELECT t.id::VARCHAR AS id, t.content, t.created_at::VARCHAR AS created, t.kind, a.cell_id IS NOT NULL AS included FROM text_cells t LEFT JOIN app_cells a ON a.cell_id = t.id WHERE t.analysis_id = ? ORDER BY t.created_at, t.id', [book.id]);
  return Response.json(await notebookCells(book, result.getRowObjects()));
}

export async function POST(request, { params }) {
  const book = await notebook(params);
  if (!book) return new Response(null, { status: 404 });
  const cell = await request.json().catch(() => null);
  if (!validId(cell?.id)) return new Response(null, { status: 400 });
  const kind = cell.kind === undefined ? 'text' : cell.kind;
  if (kind === 'chart' || kind === 'pivot') return saveConfiguredCell(book, cell);
  if (!['text', 'sql', 'python'].includes(kind)) return new Response(null, { status: 400 });
  await book.db.run('INSERT INTO text_cells (id, analysis_id, kind) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [cell.id, book.id, kind]);
  const result = await book.db.runAndReadAll('SELECT id::VARCHAR AS id, content, kind, created_at::VARCHAR AS created FROM text_cells WHERE analysis_id = ? AND id = ? AND kind = ?', [book.id, cell.id, kind]);
  const row = result.getRowObjects()[0];
  return row ? Response.json(row) : new Response(null, { status: 409 });
}

function validId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export async function PATCH(request, { params }) {
  const book = await notebook(params);
  if (!book) return new Response(null, { status: 404 });
  const cell = await request.json().catch(() => null);
  if (!validId(cell?.id) || typeof cell.content !== 'string') return new Response(null, { status: 400 });
  const result = await book.db.runAndReadAll("UPDATE text_cells SET content = ? WHERE analysis_id = ? AND id = ? AND kind IN ('text','sql','python') RETURNING id", [cell.content, book.id, cell.id]);
  return new Response(null, { status: result.getRows().length ? 204 : 404 });
}
