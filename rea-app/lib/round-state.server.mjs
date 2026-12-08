import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const analysisIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const directory = () => path.resolve('.data/ai-runs');
const file = id => path.join(directory(), id, 'round.json');
// The desktop app owns a single Node process. Route bundles share this set.
// After a restart, unfinished records have no owner and are recovered on first read.
const active = globalThis[Symbol.for('madbi.active-rounds')] ??= new Set();

function save(id, record) {
  const dest = file(id);
  mkdirSync(path.dirname(dest), {recursive:true});
  const temp = dest + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(record), {mode:0o600});
  renameSync(temp, dest);
}

export function readRound(id) {
  if (!analysisIdPattern.test(id)) throw new Error('잘못된 회차 ID입니다.');
  let record;
  try { record = JSON.parse(readFileSync(file(id), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (record.status === 'building' && !active.has(id)) {
    record.status = 'failed';
    save(id, record);
  }
  return {rootId:id, parentId:null, number:1, keyColumns:[], status:'ready', ...record, id};
}

export function roundIsVisible(id) {
  const record = readRound(id);
  return !record || record.status === 'ready';
}

export function relatedRounds(rootId) {
  let dirs;
  try { dirs = readdirSync(directory(), {withFileTypes:true}); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return dirs.filter(d => d.isDirectory() && analysisIdPattern.test(d.name))
    .map(d => readRound(d.name)).filter(round => round?.rootId === rootId);
}

export function beginRound(id, record) {
  active.add(id);
  try { save(id, record); }
  catch (error) { active.delete(id); throw error; }
}

export function finishRound(id, record, status) {
  try { save(id, {...record, status}); }
  finally { active.delete(id); }
}
