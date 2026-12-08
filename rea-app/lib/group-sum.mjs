export const groupRowLimit = 100;
const identityFields = ['requestId','analysisId','cellId','sourceId','inputVersion','codeVersion','groupIndex','valueIndex'];

export function matchesGroupSum(key, result, columns) {
  if (key.denominatorIndex!==undefined) {
    return result?.status==='completed' && identityFields.every(field=>key[field]===result[field]) &&
      result.denominatorIndex===key.denominatorIndex && typeof result.ratioAvailable==='boolean' &&
      typeof result.executionId==='string' && !!result.executionId && typeof result.truncated==='boolean' &&
      Array.isArray(result.columns) && result.columns.length===3 &&
      result.columns[0]===columns[key.groupIndex] && result.columns[1]===columns[key.valueIndex]+' 합계' &&
      result.columns[2]===columns[key.denominatorIndex]+' 합계' &&
      Array.isArray(result.rows) && result.rows.length<=groupRowLimit &&
      result.rows.every(row=>Array.isArray(row) && row.length===3 && typeof row[0]==='string' &&
        row.slice(1).every(n=>n===null || (typeof n==='string' && /^-?\d+(?:\.\d+)?$/.test(n))));
  }
  return result?.status === 'completed' && identityFields.every(field => key[field] === result[field]) &&
    typeof result.executionId === 'string' && result.executionId.length > 0 &&
    Array.isArray(result.columns) && result.columns.length === 2 &&
    result.columns[0] === columns[key.groupIndex] && result.columns[1] === columns[key.valueIndex] + ' 합계' &&
    typeof result.truncated === 'boolean' && Array.isArray(result.rows) && result.rows.length <= groupRowLimit &&
    (!result.truncated || result.rows.length === groupRowLimit) &&
    result.rows.every(row => Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' &&
      typeof row[1] === 'string' && /^-?\d+(?:\.\d+)?$/.test(row[1]));
}
