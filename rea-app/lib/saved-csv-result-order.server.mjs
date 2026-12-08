import { savedCsvAggregate } from './saved-csv-aggregate.server.mjs';
import { rememberQuestionResult } from './result-intent.server.mjs';
import { retirePythonRatioInput } from './python-group-ratio.server.mjs';
import { latestSqlResult } from './sql-result-order.server.mjs';

export function runSavedCsvResult(request,id,cellId,readInput) {
  return latestSqlResult(id,cellId,async commit=>{
    const response=await savedCsvAggregate(request,id,cellId,readInput);
    if (!response.ok) return response;
    const result=await response.clone().json();
    if (!commit(()=>{
      rememberQuestionResult('sql',result);
      retirePythonRatioInput(id,cellId);
    })) return Response.json({error:'같은 셀의 더 최근 실행 결과가 있습니다.'},{status:409});
    return response;
  });
}
