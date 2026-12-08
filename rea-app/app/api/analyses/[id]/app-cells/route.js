import { notebook } from '../../../../../lib/notebook';

async function changeMembership(request, { params }, included) {
  const book = await notebook(params);
  if (!book) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return new Response(null, { status: 400 });
  const owner = await book.db.runAndReadAll(
    "SELECT id FROM text_cells WHERE id = try_cast(? AS UUID) AND analysis_id = ? AND (kind = 'text' OR (kind IN ('chart','pivot') AND ?))",
    [body.id, book.id, included],
  );
  if (!owner.getRows().length) return new Response(null, { status: 404 });
  if (included) {
    await book.db.run('INSERT INTO app_cells (cell_id) VALUES (?) ON CONFLICT DO NOTHING', [body.id]);
  } else {
    await book.db.run('DELETE FROM app_cells WHERE cell_id = ?', [body.id]);
  }
  return new Response(null, { status: 204 });
}

export function PUT(request, context) {
  return changeMembership(request, context, true);
}

export function DELETE(request, context) {
  return changeMembership(request, context, false);
}
