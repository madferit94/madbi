export function resultQuestionKey(packet) {
  const {questionId, providerId, modelId, sessionId} = packet;
  const {analysisId, cellId, executionId, inputVersion, codeVersion, kind} = packet.attachment;
  return {questionId, providerId, modelId, sessionId, analysisId, cellId, executionId, inputVersion, codeVersion, kind};
}

export function matchesResultQuestion(key, record) {
  return record != null && Object.keys(key).every(field => record[field] === key[field]);
}
