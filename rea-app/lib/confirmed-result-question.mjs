import { pythonColumnAttachment } from './python-column-summary.mjs';

// Materialize only the displayed, already validated result on explicit confirmation.
export function confirmedResultQuestion({kind, result, recipient, question, questionId}) {
  const {provider, model, sessionId} = recipient;
  if (!provider?.id || !model?.id || !sessionId || !question.trim() || !questionId) return null;
  const attachment = resultAttachment(kind, result);
  return attachment ? {questionId, question, providerId:provider.id, modelId:model.id, sessionId, attachment} : null;
}

export function resultAttachment(kind, result) {
  let data;
  if (kind === 'python') {
    data = pythonColumnAttachment(result);
    if (!data) return null;
  } else if (kind === 'sql' && result.resultKind === 'saved-csv-aggregate' && result.status === 'completed' &&
      ['count-all','count-distinct'].includes(result.operation) && typeof result.label === 'string' &&
      Number.isSafeInteger(result.value) && result.value >= 0 && result.columns?.length === 1 &&
      result.columns[0] === result.label && result.rows?.length === 1 && result.rows[0]?.length === 1 &&
      result.rows[0][0] === result.value) {
    data = {resultKind:result.resultKind, operation:result.operation, columns:[result.label], rows:[[result.value]]};
  } else if (kind === 'sql' && result.status === 'completed' && !result.resultKind) {
    data = {groupIndex:result.groupIndex, valueIndex:result.valueIndex,
      columns:[...result.columns], rows:result.rows.map(row => [...row]), truncated:result.truncated};
  } else return null;
  const {requestId, executionId, analysisId, cellId, sourceId, inputVersion, codeVersion} = result;
  return {kind, requestId, executionId, analysisId, cellId, sourceId, inputVersion, codeVersion, ...data};
}
