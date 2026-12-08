import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { existingConnection, listAnalyses } from '../../../../lib/analyses';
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
  const recentIds = (await listAnalyses()).slice(-60).map(row => row.id);
  if (!recentIds.length) return Response.json([]);
  const hidden = await readHidden();
  const db = await existingConnection();
  const rows = await db.runAndReadAll(`SELECT id::VARCHAR AS id, source_id, CAST(created_at AS VARCHAR) AS created_at,
      json_extract_string(csv_snapshot, '$.name') AS snap_name, json_array_length(json_extract(csv_snapshot, '$.rows')) AS snap_rows,
      json_extract_string(csv_file, '$.name') AS file_name, CAST(json_extract(csv_file, '$.rows') AS BIGINT) AS file_rows
    FROM (SELECT * FROM main.analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot, NULL::VARCHAR AS csv_file WHERE FALSE)
    WHERE id IN (${recentIds.map(() => '?').join(',')})
    ORDER BY created_at DESC, id DESC`, recentIds);
  const out = [], running = new Set(runningIds()), stopped = new Set(interruptedIds());
  for (const r of rows.getRowObjects()) {
    let cells = 0;
    try { cells = (await readdir(path.resolve('.data/ai-runs', r.id))).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)).length; } catch {}
    const builtIn = sources.find(s => s.id === r.source_id);
    out.push({ id: r.id, name: r.file_name ?? r.snap_name ?? builtIn?.name ?? r.source_id, rows: Number(r.file_rows ?? r.snap_rows ?? builtIn?.rows.length ?? 0),
      large: Boolean(r.file_name), createdAt: r.created_at, cells, hidden: hidden.has(r.id), running: running.has(r.id), interrupted: stopped.has(r.id) });
  }
  return Response.json(out, {headers:{'Cache-Control':'no-store'}});
}

// {id, hidden: true|false}: hide an analysis from (or bring it back to) the home list.
export async function POST(request) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(() => null);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(String(body?.id ?? ''))) return Response.json({error:'분석 ID를 확인해 주세요.'}, {status:400});
  const hidden = await readHidden();
  body.hidden ? hidden.add(body.id) : hidden.delete(body.id);
  await mkdir(path.dirname(hiddenFile()), { recursive: true });
  await writeFile(hiddenFile() + '.tmp', JSON.stringify([...hidden].slice(-500)), { mode: 0o600 });
  await rename(hiddenFile() + '.tmp', hiddenFile());
  return Response.json({ id: body.id, hidden: Boolean(body.hidden) });
}
