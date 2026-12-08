import { notebook } from '../../../../../lib/notebook';
import { previewOrderQuery } from '../../../../../lib/preview';

export async function PATCH(request, { params }) {
  const book = await notebook(params);
  if (!book) return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  const { order, cellId, direction } = body ?? {};
  if (!Array.isArray(order) || !order.every(id => typeof id === 'string') ||
      !['up', 'down'].includes(direction)) return new Response(null, { status: 400 });
  const index = order.indexOf(cellId);
  const other = index + (direction === 'up' ? -1 : 1);
  if (index < 0 || other < 0 || other >= order.length) return new Response(null, { status: 400 });

  const next = [...order];
  [next[index], next[other]] = [next[other], next[index]];
  // Compare the entire displayed order and swap in the same database statement.
  // A stale tab or a list from another analysis cannot overwrite the layout.
  const result = await book.db.runAndReadAll(`
    WITH desired AS (
      SELECT value AS id, ordinality AS pos
      FROM unnest(from_json(?, '["VARCHAR"]')) WITH ORDINALITY AS n(value, ordinality)
    )
    UPDATE app_cells SET preview_position = desired.pos FROM desired
    WHERE app_cells.cell_id::VARCHAR = desired.id
      AND (${previewOrderQuery}) = from_json(?, '["VARCHAR"]')
    RETURNING cell_id
  `, [JSON.stringify(next), book.id, JSON.stringify(order)]);
  return new Response(null, { status: result.getRows().length ? 204 : 409 });
}
