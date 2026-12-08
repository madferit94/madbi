import { randomUUID } from 'node:crypto';
import { maxCells, maxColumns, maxRows } from './csv-policy.js';

// A single SELECT over the imported CSV. Captured header text is only an array lookup.
const select = /^SELECT\s+COUNT\s*\(\s*(?:\*|DISTINCT\s+"((?:[^"]|"")+)")\s*\)\s+FROM\s+csv\s*;?$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function savedCsvAggregate(request, analysisId, cellId, readInput) {
  const fail = (error, status) => Response.json({error}, {status});
  const requestId = request.headers.get('x-request-id');
  const codeVersion = request.headers.get('x-code-version');
  const inputVersion = request.headers.get('x-input-version');
  if (request.body) {
    const reader = request.body.getReader();
    if (!(await reader.read()).done) {
      await reader.cancel();
      return fail('요청 본문은 사용할 수 없습니다.', 400);
    }
  }
  if (!uuid.test(requestId ?? '') || !/^[a-f0-9]{64}$/.test(codeVersion ?? '') ||
      inputVersion !== 'csv-' + analysisId) return fail('요청 판본을 확인해 주세요.', 400);
  const input = await readInput(analysisId, cellId);
  if (!input || input.analysisId !== analysisId || input.cellId !== cellId) return fail('원본 SQL 셀을 확인할 수 없습니다.', 404);
  if (input.codeVersion !== codeVersion || input.inputVersion !== inputVersion) return fail('저장 코드판 또는 CSV 입력판이 달라졌습니다.', 409);
  const {savedSql, columns, rows} = input;
  const match = typeof savedSql === 'string' && savedSql.length <= 512 && select.exec(savedSql.trim());
  if (!match) return fail('미실행 · 지원하는 CSV 집계 문법이 아닙니다.', 422);
  if (!Array.isArray(columns) || !columns.length || columns.length > maxColumns || !Array.isArray(rows) ||
      rows.length > maxRows || rows.length * columns.length > maxCells ||
      !rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(value => typeof value === 'string'))) {
    return fail('저장된 CSV의 크기 또는 행 형식을 확인할 수 없습니다.', 422);
  }

  let value = rows.length;
  let label = '전체 행 수';
  if (match[1] !== undefined) {
    const name = match[1].replace(/""/g, '"');
    const index = columns.indexOf(name);
    if (index < 0 || index !== columns.lastIndexOf(name)) return fail('CSV에 정확히 하나 있는 열 이름을 지정해 주세요.', 422);
    value = new Set(rows.map(row => row[index])).size;
    label = name + ' · 고유 값 수';
  }
  return Response.json({requestId, analysisId, cellId, sourceId:inputVersion, inputVersion, codeVersion,
    executionId:randomUUID(), status:'completed', resultKind:'saved-csv-aggregate',
    operation:match[1] === undefined ? 'count-all' : 'count-distinct', label, value, columns:[label], rows:[[value]]});
}
