import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const pattern = new RegExp('^madbi:analysis/(' + uuid + ')#(' + uuid + '|report)$');
export const hasEvidence = source => pattern.test(source ?? '');
const files = new Map();
async function tableKey(table) {
  if (!table.file) return digest([table.columns, table.rows]);
  const info = await stat(table.file,{bigint:true});
  const stamp = [info.ino, info.size, info.ctimeNs].join('/');
  const old = files.get(table.file);
  if (old?.stamp === stamp) return old.key;
  const hash = createHash('sha256');
  for await (const part of createReadStream(table.file)) hash.update(part);
  const key = hash.digest('hex');
  files.set(table.file,{stamp,key});
  return key;
}

export async function evidenceFor(source, reportInputs = null) {
  const match = pattern.exec(source ?? '');
  if (!match) return null;
  const [, id, target] = match;
  const {loadTable,readRun,listRuns,readParams,readTables,readReport} = await import('./analysis-agent.server.mjs');
  const table = reportInputs?.table ?? await loadTable(id);
  if (!table) return null;
  const inputs = [await tableKey(table),await readParams(id)];
  for (const extra of await readTables(id)) inputs.push([extra,await tableKey(await loadTable(extra.analysisId))]);
  const runs = target === 'report' ? reportInputs?.runs ?? await listRuns(id) : [await readRun(id,target)];
  if (!runs.length || runs.some(r=>!r)) return null;
  const report = target === 'report' ? await readReport(id) : null;
  if (target === 'report' && !report && !reportInputs) return null;
  const facts = r => [r.id,r.title,r.question,r.steps,r.result,r.text,r.answer,r.note,r.answerStale,r.specialistResult,r.specialistAnswer];
  const dataKey = digest([inputs,runs.map(facts)]);
  if (reportInputs) return {dataKey};
  const key = digest([dataKey,report?.text]);
  const run = runs[0];
  return {key, changed:Boolean(report?.dataKey && report.dataKey !== dataKey), title:table.name, rows:table.rowCount ?? table.rows.length,
    detail:report ? JSON.stringify(runs.map(r=>({셀:r.title,열:r.result?.columns,앞행:r.result?.rows?.slice(0,5),전문결과:r.specialistResult}))).slice(0,8000) : JSON.stringify({질문:run.question,실행코드:run.steps,열:run.result?.columns,앞행:run.result?.rows?.slice(0,10),전문결과:run.specialistResult}).slice(0,8000)};
}
export const contentKey = p => digest([p.title,p.type,p.tags,p.body,p.source]);
