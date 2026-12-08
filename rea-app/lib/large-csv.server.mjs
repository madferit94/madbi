import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { largePreviewRows, maxLargeColumns, maxLargeBytes } from './csv-policy.js';

// Big CSVs: the original bytes stay in .data/csv-files/<analysis>.csv and the
// analyses row keeps only metadata and a preview (csv_snapshot stays NULL so
// the small-table features cannot silently compute on a partial copy).
export const csvFilesDir = () => path.resolve('.data/csv-files');
export const csvFilePath = id => path.join(csvFilesDir(), id + '.csv');

// `accept(sha256)` decides before the file replaces anything at its final path
// (an id already used for different content must not overwrite that file).
export async function receiveLargeCsv(id, body, accept = async () => true) {
  await mkdir(csvFilesDir(), { recursive: true });
  const target = csvFilePath(id), temp = target + '.part';
  const hash = createHash('sha256');
  let length = 0;
  const out = createWriteStream(temp, { mode: 0o600 });
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxLargeBytes) { await reader.cancel(); throw Object.assign(Error('200MB 이하의 CSV를 선택해 주세요.'), { status: 413 }); }
      // Copy: the request stream may reuse its buffer before the file write flushes.
      const chunk = Buffer.from(value);
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve));
    }
    await new Promise((resolve, reject) => out.end(error => error ? reject(error) : resolve()));
    const profile = await profileCsv(temp);
    const sha256 = hash.digest('hex');
    if (!(await accept(sha256))) throw Object.assign(Error('분석 ID가 다른 표에 사용되었습니다.'), { status: 409 });
    await rename(temp, target);
    return { ...profile, bytes: length, sha256 };
  } catch (error) {
    out.destroy();
    await rm(temp, { force: true });
    throw error;
  }
}

// Reads the whole file once with DuckDB to validate it and count rows.
export async function profileCsv(file) {
  const instance = await DuckDBInstance.create(':memory:', { threads: '2' });
  const db = await instance.connect();
  try {
    const source = `read_csv(?, header = true, all_varchar = true, strict_mode = true)`;
    const head = await db.runAndReadUntil(`SELECT * FROM ${source} LIMIT ${largePreviewRows}`, largePreviewRows, [file]);
    const columns = head.columnNames();
    if (!columns.length || columns.length > maxLargeColumns) throw Object.assign(Error(`열이 없거나 ${maxLargeColumns.toLocaleString('ko-KR')}개를 넘습니다.`), { status: 422 });
    const count = await db.runAndReadAll(`SELECT COUNT(*) FROM ${source}`, [file]);
    // Keep the stored preview light for wide tables (about 20,000 cells at most, at least 20 rows).
    const keep = Math.max(20, Math.min(largePreviewRows, Math.floor(20000 / columns.length)));
    return { columns, preview: head.getRowsJson().slice(0, keep).map(r => r.map(v => v == null ? '' : String(v))), rows: Number(count.getRowsJson()[0][0]) };
  } catch (error) {
    if (error.status) throw error;
    console.error('large csv profile failed:', String(error.message).slice(0, 300));
    throw Object.assign(Error('CSV를 읽을 수 없습니다. UTF-8 인코딩, 머리글, 행별 열 수를 확인해 주세요.'), { status: 422 });
  } finally { db.closeSync(); instance.closeSync(); }
}

export async function largeFileExists(id) {
  try { return (await stat(csvFilePath(id))).isFile(); } catch { return false; }
}
