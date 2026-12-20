import { parse } from 'csv-parse/sync';
import { createHash } from 'node:crypto';
import { connection } from './analyses.js';
import { csvOptions, maxBytes, maxRows, maxColumns, maxCells, maxLargeBytes, tableColumnNames } from './csv-policy.js';
import { receiveLargeCsv } from './large-csv.server.mjs';

function fail(message, status) {
  return Response.json({ error: message }, { status });
}

async function boundedBytes(body) {
  const reader = body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, length);
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export function csvUploadOptions(headers) {
  const declared = Number(headers.get('content-length'));
  if (declared > maxLargeBytes) throw Object.assign(Error('200MB 이하의 CSV를 선택해 주세요.'), { status: 413 });
  let name;
  try { name = decodeURIComponent(headers.get('x-csv-name') ?? ''); } catch {}
  if (!name || !/\.csv$/i.test(name) || /[\/\\\u0000-\u001f]/.test(name))
    throw Object.assign(Error('파일 이름을 확인해 주세요.'), { status: 400 });
  return { name, large: declared > maxBytes || headers.get('x-csv-large') === '1' };
}

// Returns null when the original-file storage path is required.
export function smallCsvTable(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const [columns, ...rows] = parse(text, {
      ...csvOptions,
      on_record(record, context) {
        const dataRows = context.records - 1;
        if (record.length > maxColumns || dataRows > maxRows || dataRows * record.length > maxCells)
          throw new RangeError('table limit');
        return record;
      },
    });
    if (!columns) throw Object.assign(Error('헤더가 없습니다.'), { status: 422 });
    return { columns: tableColumnNames(columns), rows };
  } catch (error) {
    if (error instanceof RangeError) return null;
    if (error.status) throw error;
    throw Object.assign(Error('전체 파일의 UTF-8 인코딩, 인용 부호, 행별 열 수를 확인해 주세요.'), { status: 422 });
  }
}

export async function registerCsvAnalysis(id, headers, body) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id ?? '') || !body)
    return fail('파일이나 분석 ID를 확인해 주세요.', 400);
  let options;
  try { options = csvUploadOptions(headers); }
  catch (error) { return fail(error.message, error.status); }
  const { name } = options;
  if (options.large) return large(id, name, body);
  const bytes = await boundedBytes(body);
  if (!bytes) return fail('512 KiB 이하의 CSV를 선택해 주세요.', 413);
  let table;
  try { table = smallCsvTable(bytes); }
  catch (error) { return fail(error.message, error.status); }
  if (!table) return large(id, name, new Response(bytes).body);
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const snapshot = JSON.stringify({ name, ...table });
  const db = await connection();
  await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_snapshot VARCHAR');
  await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_source_sha256 VARCHAR');
  const sourceId = 'csv-' + id;
  // A single row owns both the analysis and its complete source snapshot.
  await db.run('INSERT INTO analyses (id, source_id, csv_snapshot, csv_source_sha256) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    [id, sourceId, snapshot, sourceSha256]);
  const existing = await db.runAndReadAll('SELECT id FROM analyses WHERE id = ? AND source_id = ? AND csv_snapshot = ?', [id, sourceId, snapshot]);
  if (!existing.getRows().length) return fail('분석 ID가 다른 표에 사용되었습니다.', 409);
  return Response.json({ id, source_id: sourceId });
}

// Over 512 KiB: keep the original file and store metadata + a preview.
async function large(id, name, body) {
  let file;
  const accept = async sha => {
    const db = await connection();
    await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_source_sha256 VARCHAR');
    const rows = (await db.runAndReadAll('SELECT csv_source_sha256 FROM analyses WHERE id = ?', [id])).getRows();
    return !rows.length || rows[0][0] === sha;
  };
  try { file = await receiveLargeCsv(id, body, accept); }
  catch (error) { return fail(error.status ? error.message : '파일을 저장하지 못했습니다.', error.status ?? 500); }
  const db = await connection();
  await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_snapshot VARCHAR');
  await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_source_sha256 VARCHAR');
  await db.run('ALTER TABLE analyses ADD COLUMN IF NOT EXISTS csv_file VARCHAR');
  const sourceId = 'csv-' + id;
  const meta = JSON.stringify({ name, columns: file.columns, preview: file.preview, rows: file.rows, bytes: file.bytes });
  await db.run('INSERT INTO analyses (id, source_id, csv_source_sha256, csv_file) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    [id, sourceId, file.sha256, meta]);
  const existing = await db.runAndReadAll('SELECT id FROM analyses WHERE id = ? AND source_id = ? AND csv_source_sha256 = ?', [id, sourceId, file.sha256]);
  if (!existing.getRows().length) return fail('분석 ID가 다른 표에 사용되었습니다.', 409);
  return Response.json({ id, source_id: sourceId, large: true, rows: file.rows });
}
