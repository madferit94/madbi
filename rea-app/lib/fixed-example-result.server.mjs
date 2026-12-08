import { randomUUID } from 'node:crypto';

export function readFixedExampleInput(db, analysisId, cellId, kind) {
  return readCsvCell(db, analysisId, cellId, kind, false);
}

export function readSavedCsvSql(db, analysisId, cellId) {
  return readCsvCell(db, analysisId, cellId, 'sql', true);
}

async function readCsvCell(db, analysisId, cellId, kind, includeSql) {
  const source = await db.runAndReadAll(
    `SELECT a.csv_snapshot, a.source_id AS input_version, a.id::VARCHAR AS analysis_id, c.id::VARCHAR AS cell_id,
            sha256(c.content) AS code_version
            ${includeSql ? ', CASE WHEN length(c.content) <= 512 THEN c.content END AS saved_sql' : ''}
       FROM analyses a JOIN text_cells c ON c.analysis_id = a.id
      WHERE a.id = try_cast(? AS UUID) AND c.id = try_cast(? AS UUID)
        AND c.kind = ? AND a.source_id = 'csv-' || a.id::VARCHAR`, [analysisId, cellId, kind]);
  const record = source.getRowObjects()[0];
  if (!record) return null;
  const { rows, columns } = JSON.parse(record.csv_snapshot);
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new Error('Invalid snapshot');
  return { rows, columns, ...(includeSql ? {savedSql:record.saved_sql} : {}), inputVersion: record.input_version, analysisId: record.analysis_id, cellId: record.cell_id, codeVersion: record.code_version };
}

export function fixedExampleResult(input, count) {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid row count');
  return { row_count: count, record: {
    analysisId: input.analysisId, cellId: input.cellId, codeVersion: input.codeVersion,
    resultVersion: randomUUID(), resultKind: 'fixed-example',
  } };
}
