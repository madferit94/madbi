import { existingConnection } from './analyses.js';
import { readAnalysisSource } from './source-column-units.server.mjs';
import { readCollaborationRecords } from './collaboration-result-source.server.mjs';

const held = reason => ({status:'hold', reason});
const text = value => typeof value === 'string' && value.trim().length > 0;
const scalar = value => value === null || ['string','boolean'].includes(typeof value) || Number.isFinite(value);
const actorKeys = ['providerId','modelId','sessionId'];
function sameActor(actor, expected) {
  return actorKeys.every(k => text(actor?.[k]) && actor[k] === expected?.[k]);
}
function publicActor(actor) {
  return Object.fromEntries(actorKeys.map(k => [k, actor[k]]));
}

export async function readCellResult(key, readRecords = readCollaborationRecords, connect = existingConnection) {
  if (!readRecords) return held('unconfigured');
  try {
    if (!['analysisId','cellId','inputVersion','codeVersion','requestId'].every(k => text(key[k]))) return held('unverified');
    const db = await connect();
    const source = await readAnalysisSource(db,key.analysisId);
    if (source?.version !== key.inputVersion) return held('unverified');
    const cell = await db.runAndReadAll(`SELECT sha256(content) AS version FROM text_cells
      WHERE analysis_id=try_cast(? AS UUID) AND id=try_cast(? AS UUID) AND kind IN ('sql','python')`,
      [key.analysisId,key.cellId]);
    if (cell.getRowObjects()[0]?.version !== key.codeVersion) return held('unverified');

    const identity = Object.freeze({...key,sourceId:source.sourceId});
    const {approval, authored, reviewed, execution} = await readRecords(identity) ?? {};
    const records = [approval, authored, reviewed, execution];
    if (!records.every(record => Object.keys(identity).every(k => record?.[k] === identity[k])) ||
        approval.status !== 'approved' || !text(approval.approvalId) || !text(approval.requesterId) ||
        !records.every(r => r.approvalId === approval.approvalId) ||
        authored.status !== 'authored' || !sameActor(authored.actor,approval.author) ||
        reviewed.status !== 'approved' || !sameActor(reviewed.actor,approval.reviewer) ||
        authored.actor.sessionId === reviewed.actor.sessionId ||
        !text(authored.artifactId) || reviewed.artifactId !== authored.artifactId ||
        execution.artifactId !== authored.artifactId || !text(reviewed.reviewId) ||
        execution.reviewId !== reviewed.reviewId || execution.status !== 'completed' ||
        !text(execution.executionId)) return held('unverified');

    const {columns, rows} = execution;
    if (!Array.isArray(columns) || !columns.length || !columns.every(text) ||
        !Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === columns.length &&
          row.every(scalar))) return held('unverified');
    return {status:'ready', ...identity, requesterId:approval.requesterId, approvalId:approval.approvalId,
      author:publicActor(authored.actor), reviewer:publicActor(reviewed.actor), executionId:execution.executionId, columns, rows};
  } catch {
    return held('unverified');
  }
}
