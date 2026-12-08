export const pythonExample = 'len(rows)';
export const pythonExampleVersion = '30bd040d1713e303f7aa78b2a80a025b35b1415d177bf8aac78785b3f0cb59e0';
const keys = ['requestId','analysisId','cellId','inputVersion','codeVersion'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function validPythonExampleKey(key, expectedCodeVersion = pythonExampleVersion) {
  return [key.requestId,key.analysisId,key.cellId].every(value=>typeof value==='string' && uuid.test(value)) &&
    key.inputVersion === 'csv-' + key.analysisId && key.codeVersion === expectedCodeVersion;
}

export function matchesPythonExample(key, result) {
  return result?.resultKind === 'trusted-python-example' && keys.every(name=>result[name]===key[name]) &&
    Number.isSafeInteger(result.row_count) && result.row_count >= 0;
}
