import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { existingConnection, listAnalysesWithDeleted } from '../../../../lib/analyses';
import { deletedAnalyses, setAnalysisDeleted } from '../../../../lib/deleted-analyses.server.mjs';
import { sources } from '../../../../lib/sources';
import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { runningIds, interruptedIds } from '../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Analyses the user hid from the home list (nothing is deleted).
const hiddenFile = () => path.resolve('.data/hidden-analyses.json');
async function readHidden() { try { return new Set(JSON.parse(await readFile(hiddenFile(), 'utf8'))); } catch { return new Set(); } }

// Home screen list: file name, size, when, and how many analysis cells.
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  // Deleted analyses come along (flagged) so the home screen can offer them back; ‘기존 원본에서’ skips them.
  let deleted;
  try { deleted = deletedAnalyses(); }
  catch { return Response.json({error:'지운 분석 기록을 읽지 못했습니다.'}, {status:500}); }
  const all = await listAnalysesWithDeleted();
  const recentIds = [...all.filter(r => !deleted.has(r.id)).slice(-60), ...all.filter(r => deleted.has(r.id))].map(row => row.id);
  if (!recentIds.length) return Response.json([]);
  const hidden = await readHidden();
  const db = await existingConnection();
  const rows = await db.runAndReadAll(`SELECT id::VARCHAR AS id, source_id, CAST(created_at AS VARCHAR) AS created_at,
      json_extract_string(csv_snapshot, '$.name') AS snap_name, json_array_length(json_extract(csv_snapshot, '$.rows')) AS snap_rows,
      json_extract_string(csv_file, '$.name') AS file_name, CAST(json_extract(csv_file, '$.rows') AS BIGINT) AS file_rows
    FROM (SELECT * FROM main.analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot, NULL::VARCHAR AS csv_file WHERE FALSE)
    WHERE id IN (SELECT unnest(?::JSON::UUID[]))
    ORDER BY created_at DESC, id DESC`, [JSON.stringify(recentIds)]);
  const out = [], running = new Set(runningIds()), stopped = new Set(interruptedIds());
  for (const r of rows.getRowObjects()) {
    let cells = 0;
    try { cells = (await readdir(path.resolve('.data/ai-runs', r.id))).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)).length; } catch {}
    const builtIn = sources.find(s => s.id === r.source_id);
    out.push({ id: r.id, name: r.file_name ?? r.snap_name ?? builtIn?.name ?? r.source_id, rows: Number(r.file_rows ?? r.snap_rows ?? builtIn?.rows.length ?? 0),
      large: Boolean(r.file_name), createdAt: r.created_at, cells, hidden: hidden.has(r.id), deleted: deleted.has(r.id),
      deletedAt: deleted.get(r.id) ?? null, running: running.has(r.id), interrupted: stopped.has(r.id) });
  }
  const deletedRows = out.filter(row => row.deleted).sort((a, b) => b.deletedAt - a.deletedAt);
  return Response.json([...out.filter(row => !row.deleted), ...deletedRows], {headers:{'Cache-Control':'no-store'}});
}

// {id, hidden: true|false}: hide an analysis from (or bring it back to) the home list.
export async function POST(request) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(() => null);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(String(body?.id ?? ''))) return Response.json({error:'분석 ID를 확인해 주세요.'}, {status:400});
  // {id, deleted}: move to / back from ‘지운 분석’ (files stay on disk).
  if ('deleted' in body) {
    if (typeof body.deleted !== 'boolean') return Response.json({error:'삭제 또는 복구 여부를 확인해 주세요.'}, {status:400});
    try { setAnalysisDeleted(body.id, body.deleted); }
    catch { return Response.json({error:'지운 분석 기록을 갱신하지 못했습니다.'}, {status:500}); }
    return Response.json({id:body.id, deleted:body.deleted});
  }
  const hidden = await readHidden();
  body.hidden ? hidden.add(body.id) : hidden.delete(body.id);
  await mkdir(path.dirname(hiddenFile()), { recursive: true });
  await writeFile(hiddenFile() + '.tmp', JSON.stringify([...hidden].slice(-500)), { mode: 0o600 });
  await rename(hiddenFile() + '.tmp', hiddenFile());
  return Response.json({ id: body.id, hidden: Boolean(body.hidden) });
}
