import { DuckDBInstance, LIST, VARCHAR, listValue } from '@duckdb/node-api';
import { existingConnection } from '../../../../../../../lib/analyses';
import { readFixedExampleInput, fixedExampleResult } from '../../../../../../../lib/fixed-example-result.server.mjs';

import {latestSqlResult} from '../../../../../../../lib/sql-result-order.server.mjs';
import {retirePythonRatioInput} from '../../../../../../../lib/python-group-ratio.server.mjs';

export async function POST(request, { params }) {
  const {id,cellId}=await params;
  return latestSqlResult(id,cellId,async commit=>{
    const response=await count(request,id,cellId);
    if (response.ok && !commit(()=>retirePythonRatioInput(id,cellId))) return new Response(null,{status:409});
    return response;
  });
}
async function count(request,id,cellId) {
  if (new URL(request.url).search) return new Response(null, { status: 400 });
  if (request.body) {
    const reader = request.body.getReader();
    if (!(await reader.read()).done) {
      await reader.cancel();
      return new Response(null, { status: 400 });
    }
  }

  const requestId = request.headers.get('x-local-sql-request');
  if (requestId !== null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId))
    return new Response(null, { status: 400 });
  let memory;
  let session;
  try {
    const db = await existingConnection();
    const input = await readFixedExampleInput(db, id, cellId, 'sql');
    if (!input) return new Response(null, { status: 404 });
    const { rows } = input;

    memory = await DuckDBInstance.create(':memory:', {
      enable_external_access: 'false', autoinstall_known_extensions: 'false',
      autoload_known_extensions: 'false', threads: '1',
    });
    session = await memory.connect();
    const result = await session.runAndReadAll(
      'SELECT COUNT(*) AS row_count FROM UNNEST(?) AS source(row_data)',
      [listValue(rows.map(row => listValue(row)))], [LIST(LIST(VARCHAR))]);
    const resultRows = result.getRows().map(([count]) => [Number(count)]);
    const receipt = fixedExampleResult(input, resultRows[0][0]);
    if (requestId) receipt.localSql = {
      requestId, analysisId: input.analysisId, cellId: input.cellId, inputVersion: input.inputVersion,
      codeVersion: input.codeVersion, executionId: receipt.record.resultVersion,
      columns: result.columnNames(), rows: resultRows,
    };
    return Response.json(receipt);
  } catch {
    return Response.json({ error: '행 수를 계산하지 못했습니다.' }, { status: 500 });
  } finally {
    session?.disconnectSync();
    memory?.closeSync();
  }
}
