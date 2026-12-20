import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { loadTable } from './analysis-agent.server.mjs';
import { inspectRoundTable } from './analysis-engine.server.mjs';
import { csvUploadOptions, registerCsvAnalysis, smallCsvTable } from './csv-import.server.mjs';
import { maxBytes, maxLargeBytes } from './csv-policy.js';
import { profileCsv } from './large-csv.server.mjs';

const numeric = type => /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|DOUBLE|DECIMAL)/.test(String(type));
export async function prepareRoundSource(request) {
  if (!request.body) throw Object.assign(Error('갱신할 파일을 선택해 주세요.'), { status: 400 });
  const options = csvUploadOptions(request.headers);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'madbi-round-'));
  const file = path.join(dir, 'upload.csv');
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    // Inspect and persist exactly the same bytes. Keep the upload out of the analysis store until it passes.
    const hash = createHash('sha256');
    let size = 0;
    const meter = new Transform({ transform(chunk, _, done) {
      size += chunk.length;
      if (size > maxLargeBytes) return done(Object.assign(Error('200MB 이하의 CSV를 선택해 주세요.'), { status: 413 }));
      hash.update(chunk);
      done(null, chunk);
    } });
    await pipeline(Readable.fromWeb(request.body), meter, createWriteStream(file, { mode: 0o600 }));
    const sourceSha256 = hash.digest('hex');
    let table;
    if (!options.large && size <= maxBytes) table = smallCsvTable(await readFile(file));
    if (!table) {
      await profileCsv(file);
      table = { file };
    }
    return {
      sourceSha256, cleanup,
      async check(parentId, keyColumns = []) {
        const parent = await loadTable(parentId);
        if (!parent) throw Object.assign(Error('이전 회차의 원본을 찾지 못했습니다.'), { status: 404 });
        const before = await inspectRoundTable(parent);
        const after = await inspectRoundTable(table, keyColumns, before.columns);
        const columns = new Map(after.columns.map(c => [c.name, c]));
        const required = new Set([...before.columns.map(c => c.name), ...keyColumns]);
        const missingColumns = [...required].filter(name => !columns.has(name));
        const typeChanges = [], typeNotes = [];
        for (const oldColumn of before.columns) {
          const curr = columns.get(oldColumn.name);
          // Whole numbers one month and decimals the next is the same kind of column, not a changed one.
          if (curr && curr.type !== oldColumn.type && numeric(curr.type) && numeric(oldColumn.type)) typeNotes.push({ column: oldColumn.name, before: oldColumn.type, after: curr.type });
          else if (curr && curr.type !== oldColumn.type) typeChanges.push({
            column: oldColumn.name, before: oldColumn.type, after: curr.type,
            beforeExample: oldColumn.example, afterExample: curr.example,
          });
        }
        const duplicateRows = after.duplicateRows;
        return { ok: !missingColumns.length && !typeChanges.length && !duplicateRows.length,
          missingColumns, typeChanges, typeNotes, duplicateRows, keyColumns, blockedReason: '' };
      },
      async persist(id) {
        const headers = new Headers({ 'x-csv-name': encodeURIComponent(options.name), 'content-length': String(size) });
        if (table.file) headers.set('x-csv-large', '1');
        const stream = createReadStream(file);
        try {
          const result = await registerCsvAnalysis(id, headers, Readable.toWeb(stream));
          const saved = await result.json();
          if (!result.ok) throw Object.assign(Error(saved.error), { status: result.status });
          return saved;
        } finally { stream.destroy(); }
      },
    };
  } catch (error) { await cleanup(); throw error; }
}
