import { connection, listAnalyses } from '../../../lib/analyses';
import { sources } from '../../../lib/sources';

export async function GET() {
  return Response.json(await listAnalyses(), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (!sources.some(source => source.id === body?.source_id) ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body?.id)) {
    return Response.json({ error: '원본 또는 분석 ID가 올바르지 않습니다.' }, { status: 400 });
  }
  const conn = await connection();
  await conn.run('INSERT INTO analyses (id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [body.id, body.source_id]);
  const result = await conn.runAndReadAll('SELECT id::VARCHAR AS id, source_id FROM analyses WHERE id = ?', [body.id]);
  const record = result.getRowObjects()[0];
  if (record.source_id !== body.source_id) return new Response(null, { status: 409 });
  return Response.json(record);
}
