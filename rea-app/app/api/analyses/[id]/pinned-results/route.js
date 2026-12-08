import {existingConnection} from '../../../../../lib/analyses.js';
import {workbookExecution} from '../../../../../lib/table-question.server.mjs';

const reply = (body, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}});

export async function GET(_request, {params}) {
  const {id} = await params;
  const db = await existingConnection();
  const tables = await db.runAndReadAll("SELECT 1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name='main' AND table_name='pinned_table_results'");
  if (!tables.getRows().length) return reply([]);
  const pins = await db.runAndReadAll(`SELECT snapshot,workbook_owner FROM
    (SELECT * FROM main.pinned_table_results UNION ALL BY NAME SELECT NULL::VARCHAR AS workbook_owner WHERE FALSE)
    WHERE analysis_id=try_cast(? AS UUID) ORDER BY pinned_at,execution_id`, [id]);
  return reply(pins.getRows().map(([snapshot,owner])=>evidence(JSON.parse(snapshot),owner)));
}

// Tell the window whether this pin can still prove its source edition, so a pin
// saved the old way shows a reason and a next step instead of a failing link.
// workbookBlock names the server's refusal in advance: no edition evidence at all,
// or evidence from an analysis imported before source digests were recorded
// (re-pinning cannot fix that one; the CSV must be imported as a new analysis).
function evidence(snapshot, stored) {
  let owner = null;
  try { owner = stored ? JSON.parse(stored) : workbookExecution(snapshot.executionId)?.owner ?? null; } catch {}
  const workbookBlock = !owner ? 'pin_evidence_missing'
    : /^[a-f0-9]{64}$/.test(owner.sourceSha256 ?? '') ? null : 'source_digest_missing';
  return {...snapshot, workbookEvidence:workbookBlock===null, workbookBlock};
}

export async function POST(request, {params}) {
  const {id} = await params;
  const key = await request.json().catch(()=>null);
  const execution = workbookExecution(key?.executionId);
  const result = execution?.result;
  if (!result?.questionId || result.analysisId!==id || result.questionId!==key?.questionId)
    return reply({error:'이 분석의 질문과 실행을 확인할 수 없습니다.'},409);
  const db = await existingConnection();
  await db.run(`CREATE TABLE IF NOT EXISTS pinned_table_results (
    analysis_id UUID NOT NULL REFERENCES analyses(id), execution_id UUID NOT NULL,
    snapshot VARCHAR NOT NULL, pinned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(analysis_id,execution_id))`);
  await db.run('ALTER TABLE pinned_table_results ADD COLUMN IF NOT EXISTS workbook_owner VARCHAR');
  await db.run(`INSERT INTO pinned_table_results (analysis_id,execution_id,snapshot,workbook_owner)
    SELECT id,?::UUID,?,? FROM analyses WHERE id=try_cast(? AS UUID) AND source_id=?
    ON CONFLICT DO NOTHING`,[result.executionId,JSON.stringify(result),execution.owner ? JSON.stringify(execution.owner) : null,id,result.sourceId]);
  const saved = await db.runAndReadAll('SELECT snapshot,workbook_owner FROM pinned_table_results WHERE analysis_id=try_cast(? AS UUID) AND execution_id=?::UUID',[id,result.executionId]);
  return saved.getRows().length ? reply(evidence(JSON.parse(saved.getRows()[0][0]),saved.getRows()[0][1])) : reply({error:'프로젝트와 원본이 일치하지 않습니다.'},409);
}
