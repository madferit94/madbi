// The only supported local operation is the server's fixed CSV COUNT(*).
export function matchesLocalSql(key, result, record, count) {
  return ['requestId','analysisId','cellId','inputVersion','codeVersion'].every(field =>
    typeof key[field] === 'string' && key[field].length > 0 && result?.[field] === key[field]) &&
    record?.resultKind === 'fixed-example' && record.analysisId === key.analysisId &&
    record.cellId === key.cellId && record.codeVersion === key.codeVersion &&
    typeof result.executionId === 'string' && result.executionId.length > 0 && result.executionId === record.resultVersion &&
    Array.isArray(result.columns) && result.columns.length === 1 && result.columns[0] === 'row_count' &&
    Array.isArray(result.rows) && result.rows.length === 1 && Array.isArray(result.rows[0]) &&
    result.rows[0].length === 1 && Number.isSafeInteger(count) && count >= 0 && result.rows[0][0] === count;
}
