import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { existingConnection } from './analyses.js';
import { analysisIdPattern, readRound, relatedRounds } from './round-state.server.mjs';

export const requestError = (message, status = 422) => Object.assign(new Error(message), {status});
const rootRound = id => ({id, rootId:id, parentId:null, number:1, keyColumns:[], status:'ready'});

function settingsPath(rootId) {
  if (!analysisIdPattern.test(rootId)) throw requestError('회차 계열을 확인해 주세요.');
  return path.resolve('.data/round-families', rootId, 'settings.json');
}

export function familySettings(current) {
  try { return JSON.parse(readFileSync(settingsPath(current.rootId), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return {keyColumns:readRound(current.rootId)?.keyColumns ?? current.keyColumns ?? [], metrics:[]};
}

// Apply changes to the latest settings in one synchronous section. Concurrent
// saves of a key and a metric must not overwrite each other's changes.
export function updateFamily(current, change) {
  const next = change(familySettings(current));
  const file = settingsPath(current.rootId);
  mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const temp = file+'.'+randomUUID()+'.tmp';
  writeFileSync(temp, JSON.stringify(next), {mode:0o600});
  renameSync(temp,file);
  return next;
}

export async function currentRound(id) {
  if (!analysisIdPattern.test(id)) throw requestError('분석 ID를 확인해 주세요.',400);
  const db = await existingConnection();
  const row = (await db.runAndReadAll('SELECT source_id FROM analyses WHERE id = ?', [id])).getRowObjects()[0];
  const current = readRound(id) ?? rootRound(id);
  if (!row || current.status !== 'ready') throw requestError('열 수 있는 회차를 찾지 못했습니다.',404);
  return {current:{...current, keyColumns:familySettings(current).keyColumns}, sourceId:row.source_id};
}

export function readyFamily(current) {
  const family = relatedRounds(current.rootId).filter(r=>r.status === 'ready');
  if (!family.some(r=>r.id === current.rootId)) family.push(rootRound(current.rootId));
  return family.sort((a,b)=>a.number-b.number).map(({id,number,parentId})=>({id,number,parentId}));
}
