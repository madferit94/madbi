import { latestSqlResult } from '../../../../../../../lib/sql-result-order.server.mjs';
import { publishPythonRatioInput, retirePythonRatioInput } from '../../../../../../../lib/python-group-ratio.server.mjs';
import { pairedGroupSums } from '../../../../../../../lib/paired-group-sums.server.mjs';
import { forgetSqlQuestionResult, rememberQuestionResult } from '../../../../../../../lib/result-intent.server.mjs';
import { randomUUID } from 'node:crypto';
import { existingConnection } from '../../../../../../../lib/analyses.js';
import { readAnalysisSource } from '../../../../../../../lib/source-column-units.server.mjs';
import { runGroupSum } from '../../../../../../../lib/run-group-sum.server.mjs';

const json = (body, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}});
const changed = () => json({error:'원본 또는 저장된 셀 판본이 달라졌습니다. 분석을 다시 열어 주세요.'},409);

export async function POST(request, {params}) {
  const {id:analysisId,cellId} = await params;
  return latestSqlResult(analysisId,cellId,commit=>execute(request,analysisId,cellId,commit));
}

async function execute(request,analysisId,cellId,commit) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.requestId) ||
      typeof body.codeVersion !== 'string' || !/^[a-f0-9]{64}$/.test(body.codeVersion) ||
      typeof body.inputVersion !== 'string' || typeof body.sourceId !== 'string' ||
      !Number.isSafeInteger(body.groupIndex) || !Number.isSafeInteger(body.valueIndex) ||
      body.groupIndex === body.valueIndex) return json({error:'서로 다른 그룹 열과 값 열을 선택해 주세요.'},400);
  if (body.analysisId !== analysisId || body.cellId !== cellId) return changed();
  const {requestId,codeVersion,inputVersion,sourceId,groupIndex,valueIndex} = body;
  try {
    const db = await existingConnection();
    const current = await readAnalysisSource(db,analysisId);
    if (current?.version !== inputVersion || current.sourceId !== sourceId) return changed();
    const cell = await db.runAndReadAll(`SELECT sha256(c.content) AS version FROM text_cells c
      JOIN analyses a ON c.analysis_id=a.id WHERE a.id=try_cast(? AS UUID) AND a.source_id=?
      AND c.id=try_cast(? AS UUID) AND c.kind='sql'`,[analysisId,sourceId,cellId]);
    if (cell.getRowObjects()[0]?.version !== codeVersion) return changed();
    const {columns,rows} = current.source;
    if (![groupIndex,valueIndex].every(i => i>=0 && i<columns.length)) return json({error:'원본 열 범위를 확인해 주세요.'},400);
    const paired = Object.hasOwn(body,'denominatorIndex');
    const denominator=body.denominatorIndex;
    if (paired && (sourceId!=='csv-'+analysisId || !Number.isInteger(denominator) ||
        denominator<0 || denominator>=columns.length || [groupIndex,valueIndex].includes(denominator)))
      return json({error:'같은 CSV에서 서로 다른 세 열을 선택하세요.'},400);
    const aggregate=paired ? await pairedGroupSums(db,rows,groupIndex,valueIndex,denominator)
      : await runGroupSum(db,rows,groupIndex,valueIndex);
    if (aggregate.error) return json({error:aggregate.error},422);
    const result={status:'completed',requestId,analysisId,cellId,sourceId,inputVersion,codeVersion,groupIndex,valueIndex,
      executionId:randomUUID(),columns:[columns[groupIndex],columns[valueIndex]+' 합계'],
      truncated:aggregate.truncated,rows:aggregate.rows};
    if (!commit(()=>{
      retirePythonRatioInput(analysisId,cellId);
      if (paired) {
        result.denominatorIndex=denominator;
        result.columns.push(columns[denominator]+' 합계');
        result.ratioAvailable=publishPythonRatioInput(result);
        forgetSqlQuestionResult(analysisId,cellId);
      } else rememberQuestionResult('sql',result);
    })) return changed();
    return json(result);
  } catch {
    return json({error:'로컬 그룹 합계를 계산할 수 없습니다. 원본과 합계 범위를 확인해 주세요.'},500);
  }
}
