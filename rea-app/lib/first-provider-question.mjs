const nonempty = value => typeof value === 'string' && value.trim().length > 0;

const contextKeys = ['analysisId', 'cellId', 'codeVersion', 'resultVersion', 'resultKind'];

function matchesContext(expected, observed) {
  return observed != null && contextKeys.every(key => observed[key] === expected[key]);
}

// added is the panel owner's explicit attachment. record is the result owner's
// independent version reference. For examples, codeVersion identifies the
// accompanying draft, not the program that produced the example.
export function questionCellReference(attachment) {
  const added = attachment?.added;
  if (!added || !contextKeys.every(key => nonempty(added[key])) ||
      !['fixed-example', 'executed-code'].includes(added.resultKind) ||
      !matchesContext(added, attachment.record)) return null;
  return Object.freeze(Object.fromEntries(contextKeys.map(key => [key, added[key]])));
}

export async function submitFirstQuestion(input, sendQuestion) {
  if (typeof sendQuestion !== 'function' || !input ||
      ![input.providerId, input.sessionId, input.modelId, input.questionId, input.question].every(nonempty)) {
    return { status: 'unsent' };
  }
  const { providerId, sessionId, modelId, questionId, question } = input;
  const cell = questionCellReference(input.attachment);
  if (input.attachment != null && !cell) return { status: 'unsent' };
  const context = cell ? { cell } : {};
  try {
    const reply = await sendQuestion(Object.freeze({ providerId, sessionId, modelId, questionId, question, ...context }));
    if (reply?.status === 'answered' && reply.providerId === providerId && reply.sessionId === sessionId &&
        reply.modelId === modelId && reply.questionId === questionId && nonempty(reply.answer) &&
        (cell ? matchesContext(cell, reply.cell) : reply.cell == null)) {
      return { status: 'answered', answer: reply.answer, ...context };
    }
  } catch {
    // The owner may have received the question even if the reply was lost.
  }
  return { status: 'unconfirmed' };
}
