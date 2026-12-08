import { existingConnection } from '../../../../../../../lib/analyses';
import { runPythonSample } from '../../../../../../../lib/python-sample.server.mjs';

export async function POST(request, { params }) {
  const expected = request.headers.get('x-code-version');
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) return new Response(null, { status: 400 });
  if (request.body) {
    const reader = request.body.getReader();
    if (!(await reader.read()).done) {
      await reader.cancel();
      return new Response(null, { status: 400 });
    }
  }
  const { id, cellId } = await params;
  const db = await existingConnection();
  const data = await db.runAndReadAll(
    "SELECT content, sha256(content) AS version FROM text_cells WHERE analysis_id = try_cast(? AS UUID) AND id = try_cast(? AS UUID) AND kind = 'python'",
    [id, cellId]);
  const [cell] = data.getRowObjects();
  if (!cell) return new Response(null, { status: 404 });
  if (cell.version !== expected) return new Response(null, { status: 412 });
  const result = await runPythonSample(cell.content);
  if (!result) return new Response(null, { status: 429 });
  return Response.json({ cellId, version: cell.version, ...result });
}
