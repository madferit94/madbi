import { pythonRowCount } from '../../../../../../../lib/python-row-count';
import { existingConnection } from '../../../../../../../lib/analyses';
import { readFixedExampleInput, fixedExampleResult } from '../../../../../../../lib/fixed-example-result.server.mjs';

export async function POST(request, { params }) {
  if (new URL(request.url).search) return new Response(null, { status: 400 });
  if (request.body) {
    const reader = request.body.getReader();
    if (!(await reader.read()).done) {
      await reader.cancel();
      return new Response(null, { status: 400 });
    }
  }
  const { id, cellId } = await params;
  try {
    const db = await existingConnection();
    const input = await readFixedExampleInput(db, id, cellId, 'python');
    if (!input) return new Response(null, { status: 404 });
    const { rows } = input;

    const count = await pythonRowCount(rows);
    if (count === null) return Response.json({ error: 'Python 예제가 실행 중입니다. 잠시 후 다시 시도해 주세요.' }, { status: 429 });
    return Response.json(fixedExampleResult(input, count));
  } catch {
    return Response.json({ error: 'Python 예제를 실행하지 못했습니다. 로컬 Python 실행기를 확인해 주세요.' }, { status: 500 });
  }
}
