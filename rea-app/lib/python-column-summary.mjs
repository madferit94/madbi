export const pythonSummary = 'sum(values), len(values)';
export const pythonSummaryVersion = '8fa94f598bf44e8dc337ac55f2c89d99d5c2e8f03aff8d762ed9dffdb5c7a1f4';

export const pythonSumOnly = 'sum(values)';
export const pythonSumOnlyVersion = '697cdad8ddab15354c3df32528d2af9602ac657eacb5f0755759f5cb2646ba84';

export function pythonSummaryMode(savedExpression) {
  if (savedExpression === pythonSumOnly) return {operation:'sum', codeVersion:pythonSumOnlyVersion};
  if (savedExpression === pythonSummary) return {operation:'summary', codeVersion:pythonSummaryVersion};
  return null;
}

export const validPythonColumnUnit = unit =>
  unit === null || (typeof unit === 'string' && unit.length > 0 && unit === unit.trim());

const validSum = sum => typeof sum === 'string' && /^-?\d{1,52}(?:\.\d{1,48})?$/.test(sum);

export function validPythonSummary(result, codeVersion = pythonSummaryVersion) {
  if (codeVersion === pythonSumOnlyVersion) {
    return !Object.hasOwn(result, 'count') && (result.sum === null || validSum(result.sum));
  }
  return codeVersion === pythonSummaryVersion && Number.isSafeInteger(result.count) && result.count >= 0 &&
    (result.count === 0 ? result.sum === null : validSum(result.sum));
}

// Project only the metrics provided by the saved expression.
export function pythonColumnAttachment(result) {
  if (result?.resultKind !== 'trusted-python-column-summary' ||
    !Number.isInteger(result.columnIndex) || result.columnIndex < 0 || result.columnIndex > 99 ||
    typeof result.columnName !== 'string' || typeof result.codeVersion !== 'string' ||
    !validPythonSummary(result, result.codeVersion) ||
    (Object.hasOwn(result, 'unit') && !validPythonColumnUnit(result.unit))) return null;

  const {columnIndex, columnName, sum} = result;
  const unit = Object.hasOwn(result, 'unit') ? {unit:result.unit} : {};
  return result.codeVersion === pythonSumOnlyVersion
    ? {columnIndex, columnName, sum, ...unit}
    : {columnIndex, columnName, count:result.count, sum, ...unit};
}

const executionUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function matchesPythonSummary(key, columnName, result) {
  return result?.resultKind === 'trusted-python-column-summary' && result.columnName === columnName &&
    typeof result.executionId === 'string' && executionUuid.test(result.executionId) &&
    result.executionId !== key.requestId && result.sourceId === key.inputVersion &&
    Object.keys(key).every(name => result[name] === key[name]) && validPythonSummary(result, key.codeVersion) &&
    (!Object.hasOwn(result, 'unit') || validPythonColumnUnit(result.unit));
}
