import { resultQuestionKey, matchesResultQuestion } from './result-question-correlation.mjs';

// End the local wait without claiming cancellation of a provider operation.
export async function waitForProvider(operation) {
  let timer;
  try {
    return await Promise.race([operation(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Provider timeout')), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

export async function deliverResultQuestion(packet, adapter) {
  if (!adapter) return {status:'unsent', reason:'provider_unconfigured'};
  const key = resultQuestionKey(packet);
  // Selection is owned by the server for this analysis, independently of the POST.
  const selected = adapter.approvedRecipient(key.analysisId);
  if (!selected || selected.providerId !== key.providerId || selected.sessionId !== key.sessionId ||
      selected.modelId !== key.modelId) return {status:'unsent', reason:'recipient_unapproved'};

  let receipt;
  try {
    receipt = await waitForProvider(() => adapter.dispatch({ ...key, question:packet.question, attachment:packet.attachment }));
  } catch {
    return {status:'unconfirmed'};
  }
  if (receipt?.status !== 'sent' || !matchesResultQuestion(key, receipt) ||
      typeof receipt.receiptId !== 'string' || !receipt.receiptId.trim()) return {status:'unconfirmed'};
  const sent = {status:'sent', ...key, receiptId:receipt.receiptId};
  try {
    const reply = await waitForProvider(() => adapter.readReply({...key, receiptId:receipt.receiptId}));
    if (reply?.status === 'answered' && matchesResultQuestion(key, reply) && reply.receiptId === receipt.receiptId &&
        typeof reply.answer === 'string' && reply.answer.trim()) return {...sent, status:'answered', answer:reply.answer};
  } catch { /* The dispatch receipt remains valid when reading the reply fails. */ }
  return sent;
}
