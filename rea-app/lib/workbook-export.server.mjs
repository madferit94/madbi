import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { withPythonSlot } from './python-slots.mjs';
import { csvSnapshotHash } from './table-question.server.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const limit = 1024 * 1024;
const error = (status, code, message) => Response.json({error:message,code},
  {status,headers:{'Cache-Control':'no-store'}});
const unsupported = () => error(422,'unsupported_v1','이 실행을 v1 워크북으로 정확히 저장할 수 없습니다.');
const changed = () => error(409,'execution_mismatch','선택한 실행과 저장된 CSV가 일치하지 않습니다.');

export async function readWorkbookAnalysis(db, analysisId) {
  const result=await db.runAndReadAll(`SELECT source_id, csv_snapshot, csv_source_sha256 FROM
    (SELECT * FROM analyses UNION ALL BY NAME
      SELECT NULL::VARCHAR AS csv_snapshot, NULL::VARCHAR AS csv_source_sha256 WHERE FALSE)
    WHERE id=try_cast(? AS UUID)`,[analysisId]);
  return result.getRowObjects()[0];
}

function saveBytes(selection) {
  const input=Buffer.from(JSON.stringify(selection));
  if (input.length>limit) return Promise.resolve({code:65});
  return withPythonSlot(()=>new Promise(resolve=>{
    let inputError;
    const child=execFile('/Library/Developer/CommandLineTools/usr/bin/python3',
      ['-I','-S','-B',path.resolve('lib/export-workbook.py')],
      {cwd:'/',env:{},timeout:5000,maxBuffer:limit,encoding:'buffer'},(failure,buffer)=>
        resolve({code:failure?.code ?? (inputError ? 65 : 0),buffer}));
    child.stdin.on('error',failure=>{inputError=failure;});
    child.stdin.end(input);
  }));
}
// One execution keeps the accepted single-run contract (same checks in the same
// order, same messages, same file name). A second, pinned execution may join it
// only when both prove the same analysis, CSV snapshot and source digest; any
// doubt rejects the whole file rather than saving one of the two.
export const workbookFilename = (executionId, companionId) => companionId
  ? `madbi-pair-${executionId}-${companionId}.madbi` : `madbi-${executionId}.madbi`;

export function workbookExportHandler(findExecution,readAnalysis,readPinned) {
  return async request=>{
    const params=new URL(request.url).searchParams;
    const analysisId=params.get('analysisId'), executionId=params.get('executionId');
    const companion=params.get('companionId');
    if (companion===null) {
      if (params.size!==2 || !uuid.test(analysisId ?? '') || !uuid.test(executionId ?? ''))
        return error(400,'invalid_selection','저장할 분석과 실행을 하나씩 선택해 주세요.');
    } else if (params.size!==3 || !uuid.test(analysisId ?? '') || !uuid.test(executionId ?? '') ||
        !uuid.test(companion) || companion===executionId || typeof readPinned!=='function')
      return error(400,'invalid_selection','현재 실행과 서로 다른 고정 실행을 하나씩 선택해 주세요.');

    const execution=findExecution(executionId);
    if (!execution) return error(404,'execution_missing','선택한 실행을 다시 계산해 주세요.');
    const executions=[execution];

    try {
      if (companion!==null) {
        const pinned=await readPinned(analysisId,companion);
        if (!pinned) return error(404,'pin_missing','이 분석에 고정된 실행을 찾을 수 없습니다. 결과를 다시 고정해 주세요.');
        executions.push(pinned);
      }
      for (const [position,{owner,result}] of executions.entries()) {
        if (!owner) return position===0 ? unsupported() : error(422,'pin_evidence_missing',
          '이 고정 결과는 판본 근거 없이 저장된 이전 방식 기록이라 한 워크북에 함께 넣을 수 없습니다. 같은 질문을 다시 계산해 새로 고정한 뒤 저장해 주세요.');
        if (owner.analysisId!==analysisId || result.sourceId!=='csv-'+analysisId || result.inputVersion!==result.sourceId)
          return changed();
        if (result.truncated || !['sum','mean'].includes(owner.operation) || !Array.isArray(result.rows))
          return unsupported();
      }
      const stored=await readAnalysis(analysisId);
      if (!stored) return error(404,'analysis_missing','저장된 분석을 찾을 수 없습니다.');
      if (typeof stored.csv_snapshot!=='string') return changed();
      const snapshotSha=csvSnapshotHash(stored.csv_snapshot);
      for (const {owner,result} of executions) {
        if (stored.source_id!==result.sourceId || snapshotSha!==owner.snapshotSha256) return changed();
        if (!sha.test(owner.sourceSha256 ?? '') || !sha.test(stored.csv_source_sha256 ?? ''))
          return error(422,'source_digest_missing','원본 확인 정보가 없는 이전 분석입니다. CSV를 새 분석으로 가져온 뒤 실행해 주세요.');
        if (stored.csv_source_sha256!==owner.sourceSha256) return changed();
      }

      const {columns,rows}=JSON.parse(stored.csv_snapshot);
      const types=new Map();
      const charts=[];
      for (const {owner,result} of executions) {
        const [group,value]=owner.indices;
        const required=[[group,'category'],[value,'decimal']];
        let filter=null;
        if (result.filter) {
          const index=columns.indexOf(result.filter.column);
          if (index<0 || index===value) return unsupported();
          required.push([index,'category']);
          filter={column:result.filter.column,eq:result.filter.value};
        }
        for (const [index,type] of required) {
          if (types.has(index) && types.get(index)!==type)
            return error(422,'column_type_conflict','한 열을 두 결과가 서로 다른 자료형(그룹·조건과 값)으로 사용해 한 워크북에 담을 수 없습니다. 각 결과를 따로 저장해 주세요.');
          types.set(index,type);
        }
        charts.push({executionId:result.executionId,x:columns[group],y:columns[value],
          specialistId:'local.'+owner.operation+'@1',expectedRows:result.rows,filter});
      }
      const selected=[...types.keys()];
      const names=selected.map(i=>columns[i]);
      if (rows.length>1000 || names.some(name=>typeof name!=='string') || new Set(names).size!==names.length)
        return unsupported();
      const outcome=await saveBytes({analysisId,datasetId:stored.source_id,sourceSha256:stored.csv_source_sha256,
        charts,names,kinds:[...types.values()],rows:rows.map(row=>selected.map(i=>row[i]))});
      if (outcome?.code===65) return unsupported();
      if (outcome?.code===66) return changed();
      const bytes=outcome?.buffer;
      if (outcome?.code!==0 || !bytes?.length || bytes.length>limit)
        return error(503,'export_unavailable','이 Mac에서 워크북을 생성할 수 없습니다.');
      return new Response(bytes,{headers:{
        'Content-Type':'application/octet-stream',
        'Content-Disposition':`attachment; filename="${workbookFilename(executionId,companion)}"`,
        'Content-Length':String(bytes.length),
        'X-MadBI-Workbook-SHA256':createHash('sha256').update(bytes).digest('hex'),
        'Cache-Control':'no-store',
      }});
    } catch {
      return error(503,'export_unavailable','저장된 원본에서 워크북을 만들 수 없습니다.');
    }
  };
}
