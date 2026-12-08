import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { existingConnection } from './analyses.js';
import { loadTable } from './analysis-agent.server.mjs';
import { csvFilePath } from './large-csv.server.mjs';
import { currentRound, familySettings, requestError } from './round-family.server.mjs';
import { materializeComparison, readComparison } from './round-compare-engine.server.mjs';

const CACHE_VERSION = 2;
const hash = text => createHash('sha256').update(text).digest('hex');
const sourceHashes = globalThis[Symbol.for('madbi.comparison-source-hashes')] ??= new Map();
const pending = globalThis[Symbol.for('madbi.comparison-queue')] ??= new Map();

async function sourceHash(id) {
  const db = await existingConnection();
  const row = (await db.runAndReadAll(`SELECT csv_file IS NOT NULL AS file_source, sha256(csv_snapshot) AS snapshot_hash
    FROM (SELECT * FROM analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_file, NULL::VARCHAR AS csv_snapshot WHERE FALSE)
    WHERE id = ?`, [id])).getRowObjects()[0];
  if (row?.snapshot_hash && !row.file_source) return row.snapshot_hash;
  if (!row?.file_source) throw requestError('비교할 CSV 원본을 찾을 수 없습니다.');
  const file = csvFilePath(id);
  const info = await stat(file,{bigint:true});
  const stamp = [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/');
  const saved = sourceHashes.get(id);
  if (saved?.stamp === stamp) return saved.sha;
  const h = createHash('sha256');
  for await (const bytes of createReadStream(file)) h.update(bytes);
  const sha = h.digest('hex');
  sourceHashes.set(id,{stamp,sha});
  return sha;
}

async function resultFor(current, options) {
  const {keyColumns, metrics} = familySettings(current);
  if (!keyColumns.length) throw requestError('먼저 행 키를 지정해 주세요.');
  const parent = (await currentRound(current.parentId)).current;
  if (parent.rootId !== current.rootId) throw requestError('부모 회차의 계열을 확인해 주세요.');
  const fingerprints = await Promise.all([sourceHash(parent.id), sourceHash(current.id)]);
  const signature = hash(JSON.stringify([CACHE_VERSION,parent.id,...fingerprints,keyColumns,metrics]));
  const dir = path.resolve('.data/round-comparisons', current.id);
  const file = path.join(dir,signature+'.duckdb');
  let cached = true;
  try { await access(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    cached = false;
    await mkdir(dir,{recursive:true,mode:0o700});
    const temp = path.join(dir, randomUUID()+'.building');
    try {
      const [before,after] = await Promise.all([loadTable(parent.id),loadTable(current.id)]);
      await materializeComparison(temp,{before,after,keyColumns,metrics});
      await chmod(temp,0o600);
      await rename(temp,file);
    } finally {
      await rm(temp,{force:true});
      await rm(temp+'.wal',{force:true});
    }
    // All opens for this child are serialized in the desktop server.
    for (const name of await readdir(dir)) {
      if (name !== path.basename(file) && /^(?:[a-f0-9]{64}\.duckdb|[a-f0-9-]{36}\.building(?:\.wal)?)$/.test(name))
        await rm(path.join(dir,name),{force:true});
    }
  }
  return {...await readComparison(file,options),cached};
}

export async function compareRound(current, options) {
  if (!current.parentId) throw requestError('비교할 다음 회차를 선택해 주세요.');
  const previous = pending.get(current.id) ?? Promise.resolve();
  const task = previous.catch(()=>{}).then(()=>resultFor(current,options));
  pending.set(current.id,task);
  try { return await task; }
  finally { if (pending.get(current.id) === task) pending.delete(current.id); }
}
