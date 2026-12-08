import { existingConnection } from '../../../../lib/analyses.js';
import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { workbookExecution } from '../../../../lib/table-question.server.mjs';
import { readWorkbookAnalysis, workbookExportHandler } from '../../../../lib/workbook-export.server.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const download=workbookExportHandler(workbookExecution,async id=>{
  try { return await readWorkbookAnalysis(await existingConnection(),id); }
  catch (failure) {
    if (failure.code==='ENOENT') return null;
    throw failure;
  }
}, async (analysisId,executionId)=>{
  const db = await existingConnection();
  const table = await db.runAndReadAll("SELECT 1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name='main' AND table_name='pinned_table_results'");
  if (!table.getRows().length) return null;
  const rows = await db.runAndReadAll(`SELECT snapshot,workbook_owner FROM
    (SELECT * FROM main.pinned_table_results UNION ALL BY NAME SELECT NULL::VARCHAR AS workbook_owner WHERE FALSE)
    WHERE analysis_id=?::UUID AND execution_id=?::UUID`,[analysisId,executionId]);
  const record = rows.getRowObjects()[0];
  if (!record) return null;
  const result = JSON.parse(record.snapshot);
  if (result.executionId !== executionId || result.analysisId !== analysisId) return null;
  // A pin saved before owners were stored is usable only while this server still
  // remembers the execution; otherwise the handler explains why and what to do.
  return {result,owner:record.workbook_owner ? JSON.parse(record.workbook_owner) : workbookExecution(executionId)?.owner};
});
export function GET(request) {
  if (!isAllowedLocalRequest('GET',request.headers.get('host'),request.headers.get('origin')))
    return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
  return download(request);
}
