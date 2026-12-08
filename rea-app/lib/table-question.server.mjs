import {runGroupSum} from './run-group-sum.server.mjs';
import {readColumnUnits} from './source-column-units.server.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {DuckDBInstance, LIST, VARCHAR, listValue} from '@duckdb/node-api';
import {sources} from './sources.js';
import {existingConnection} from './analyses.js';
import {catalogVersion} from './catalog-version.js';

// Keep the exact small result returned to the window for a subsequent download.
const results = globalThis[Symbol.for('madbi.table-question.results')] ??= new Map();
export const csvSnapshotHash = snapshot=>createHash('sha256').update(snapshot).digest('hex');
const workbookOwners = globalThis[Symbol.for('madbi.table-question.workbook-owners.v1')] ??= new Map();
export function workbookExecution(id) {
  const owner=workbookOwners.get(id);
  const result=results.get(id);
  return result && {owner,result};
}
const data = ' FROM UNNEST(?) AS csv(row_data)';
const countAll = /^(?:전체\s*)?(?:행|레코드)(?:의?\s*(?:수|개수)|은|는|이|가)?\s*(?:몇\s*(?:행|개)(?:인가요|야|예요|인가|죠)?)?(?:를?\s*알려\s*줘)?[?？.!]?$/u;
function plan(question,columns) {
  if (countAll.test(question)) return {sql:'SELECT COUNT(*) AS row_count'+data,label:'전체 행 수'};
  const grouped = /^(.+?)별\s+(.+?)\s*(합계|평균)(?:를|가|을|이)?\s*(높은 순|낮은 순|내림차순|오름차순)(?:으로|으로 보여줘|으로 정렬해줘)?[?？.!]?$/u.exec(question);
  if (grouped) {
    const indices=grouped.slice(1,3).map(token=>{
      const name=token.trim();
      return columns.indexOf(name)===columns.lastIndexOf(name) ? columns.indexOf(name) : -1;
    });
    if (indices.includes(-1) || indices[0]===indices[1]) return null;
    const sort=['높은 순','내림차순'].includes(grouped[4]) ? 'descending' : 'ascending';
    return {kind:'group',indices,sort,operation:grouped[3]==='평균'?'mean':'sum',label:question};
  }
  const match = /^(.+?)\s*(?:열의|열에서|의)\s*(?:고유(?:한)?\s*(?:값|항목)|서로 다른 값)\s*(?:수|개수|는 몇 개)(?:인가요|야|를 알려줘)?[?？.!]?$/u.exec(question);
  if (!match) return null;
  const name=match[1].trim();
  const index=columns.indexOf(name);
  if (index<0 || index!==columns.lastIndexOf(name)) return null;
  return {sql:'SELECT COUNT(DISTINCT row_data['+(index+1)+']) AS distinct_count'+data,label:name+' · 고유 값 수'};
}
export async function answerTableQuestion({sourceId,analysisId,inputVersion,question}) {
  if (typeof question!=='string' || !question.trim() || question.length>512 || typeof sourceId!=='string')
    return Response.json({error:'원본과 512자 이내의 질문을 확인해 주세요.'},{status:400});
  let source=sources.find(item=>item.id===sourceId), saved;
  if (!source && typeof analysisId==='string' && sourceId==='csv-'+analysisId && inputVersion===sourceId) {
    const db=await existingConnection();
    const rows=await db.runAndReadAll(`SELECT csv_snapshot, csv_source_sha256 FROM
      (SELECT * FROM analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_source_sha256 WHERE FALSE)
      WHERE id=try_cast(? AS UUID) AND source_id=?`,[analysisId,sourceId]);
    saved=rows.getRowObjects()[0];
    if (saved?.csv_snapshot) source=JSON.parse(saved.csv_snapshot);
  }
  if (!source) return Response.json({error:'선택한 원본을 확인할 수 없습니다.'},{status:404});
  const version=sourceId.startsWith('csv-') ? sourceId : catalogVersion(source);
  if (inputVersion && inputVersion!==version) return Response.json({error:'입력판이 변경됐습니다.'},{status:409});
  const condition = /^(.+?)\s*=\s*"([^"]*)"인 행에서\s+(.+)$/u.exec(question.trim());
  let filter = null;
  let selectedRows = source.rows;
  if (condition) {
    const column = condition[1].trim();
    const index = source.columns.indexOf(column);
    if (index < 0 || index !== source.columns.lastIndexOf(column))
      return Response.json({error:'필터에 사용할 열 이름을 하나로 확인할 수 없습니다.'},{status:422});
    filter = {column, value:condition[2]};
    selectedRows = source.rows.filter(row => String(row[index]) === filter.value);
  }
  const query=plan(condition ? condition[3] : question.trim(),source.columns);
  if (!query) return Response.json({error:'미실행 · 원본의 정확한 열 이름으로 그룹별 합계·평균·정렬, 전체 행 수 또는 고유 값 수를 질문해 주세요.'},{status:422});
  const memory=await DuckDBInstance.create(':memory:',{enable_external_access:'false',autoinstall_known_extensions:'false',autoload_known_extensions:'false',threads:'1'});
  let db;
  try {
    db=await memory.connect();
    let output;
    if (query.kind==='group') {
      const [group,value]=query.indices;
      const aggregate=await runGroupSum(db,selectedRows,group,value,query.sort,query.operation);
      if (aggregate.error) return Response.json({error:aggregate.error},{status:422});
      const unitDb = await existingConnection().catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      const units = unitDb ? await readColumnUnits(unitDb,sourceId,version) : [];
      const calculation = {
        operation:query.operation, groupColumn:source.columns[group], valueColumn:source.columns[value],
        unit:units.find(row => row.value_column_index === value)?.unit ?? null,
        sourceRows:source.rows.length, matchedRows:selectedRows.length, includedRows:aggregate.includedRows
      };
      output={...aggregate,calculation,kind:'group',sort:query.sort,columns:[source.columns[group],source.columns[value]+(query.operation==='mean'?' 평균':' 합계')]};
    } else {
      const table=await db.runAndReadAll(query.sql,[listValue(selectedRows.map(row=>listValue(row.map(String))))],[LIST(LIST(VARCHAR))]);
      output={sql:query.sql,columns:table.columnNames(),rows:table.getRows().map(([value])=>[Number(value)])};
    }
    const result={questionId:randomUUID(),analysisId,executionId:randomUUID(),sourceId,inputVersion:version,question:question.trim(),label:query.label,filter,...output};
    results.set(result.executionId,result);
    if (saved?.csv_snapshot && query.kind==='group') {
      workbookOwners.set(result.executionId,{analysisId, snapshotSha256:csvSnapshotHash(saved.csv_snapshot),
        sourceSha256:saved.csv_source_sha256,indices:query.indices,operation:query.operation});
    }
    if (results.size>256) {
      const expired=results.keys().next().value;
      results.delete(expired);
      workbookOwners.delete(expired);
    }
    return Response.json(result);
  } finally {db?.disconnectSync();memory.closeSync();}
}
export function downloadTableResult(id) {
  const result=results.get(id);
  if (!result) return new Response('이 실행 결과를 찾을 수 없습니다. 다시 계산해 주세요.',{status:404});
  const quote=value=>'"'+String(value ?? '').replaceAll('"','""')+'"';
  return new Response([result.columns,...result.rows].map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n',
    {headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="madbi-'+id+'.csv"','Cache-Control':'no-store'}});
}
