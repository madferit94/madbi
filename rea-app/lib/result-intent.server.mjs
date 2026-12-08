import { createHash } from 'node:crypto';
import { resultAttachment } from './confirmed-result-question.mjs';
import { sources } from './sources.js';
import { catalogVersion } from './catalog-version.js';

const slot = Symbol.for('rea.local-result-intents.v1');
const {latest, attempts} = globalThis[slot] ??= {latest:new Map(), attempts:new Map()};
function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 1024) map.delete(map.keys().next().value);
}
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cellKey = a => JSON.stringify([a.analysisId, a.cellId]);
export function forgetSqlQuestionResult(analysisId,cellId) {
  latest.delete(cellKey({analysisId,cellId}));
}
export function rememberQuestionResult(kind, result) {
  const attachment = resultAttachment(kind, result);
  remember(latest, cellKey(attachment), fingerprint(attachment));
  return result;
}

export async function assessResultIntent(db, id, packet) {
  const a = packet?.attachment;
  if (![packet?.questionId, packet?.providerId, packet?.modelId, packet?.sessionId, packet?.question]
      .every(value => typeof value === 'string' && value.trim()) ||
      !a || a.analysisId !== id || !['sql','python'].includes(a.kind)) return 'invalid_intent';
  const key = cellKey(a), hash = fingerprint(a);
  if (latest.get(key) !== hash) return 'stale_attachment';
  const current = await db.runAndReadAll(`SELECT a.source_id, sha256(c.content) AS code_version
    FROM analyses a JOIN text_cells c ON a.id = c.analysis_id
    WHERE a.id = try_cast(? AS UUID) AND c.id = try_cast(? AS UUID) AND c.kind = ?`, [id,a.cellId,a.kind]);
  const row = current.getRowObjects()[0];
  if (row?.source_id !== a.sourceId || row?.code_version !== a.codeVersion) return 'stale_attachment';
  const catalog = sources.find(source => source.id === row.source_id);
  const version = row.source_id === 'csv-'+id ? row.source_id : catalog && catalogVersion(catalog);
  if (version !== a.inputVersion || latest.get(key) !== hash) return 'stale_attachment';
  if (attempts.has(packet.questionId)) return 'duplicate_intent';
  remember(attempts, packet.questionId, true);
  return 'accepted';
}
