import { matchesResultQuestion, resultQuestionKey } from './result-question-correlation.mjs';

import { waitForProvider } from './result-question-provider.server.mjs';

const slot = Symbol.for('rea.answered-result-review-sources.v1');
const sources = globalThis[slot] ??= new Map();
const fields = ['reviewId', 'question', 'sourceQuestionId', 'receiptId', 'executionId',
  'providerId', 'modelId', 'sessionId'];

// Called only after the original attachment and provider reply pass the original route's checks.
export function retainReviewSource(packet, decision) {
  if (decision.status !== 'answered' || !matchesResultQuestion(resultQuestionKey(packet), decision) ||
      !decision.receiptId?.trim() || !decision.answer?.trim()) return;
  const source = {packet:structuredClone(packet), answer:decision.answer, receiptId:decision.receiptId, attempts:new Set()};
  sources.set(packet.questionId, source);
  if (sources.size > 128) sources.delete(sources.keys().next().value);
}

function prepareReview(analysisId, body, adapter) {
  if (!body || !fields.every(key => typeof body[key] === 'string' && body[key].trim()) ||
      Object.keys(body).length !== fields.length || body.reviewId === body.sourceQuestionId) return 'invalid_intent';
  const source = sources.get(body.sourceQuestionId);
  if (!source || source.receiptId !== body.receiptId || source.packet.attachment.analysisId !== analysisId ||
      source.packet.attachment.executionId !== body.executionId) return 'source_unverified';
  if (source.attempts.has(body.reviewId)) return 'duplicate_intent';
  if (source.attempts.size >= 128) return 'review_limit';
  source.attempts.add(body.reviewId);
  if (!adapter) return 'provider_unconfigured';
  const approved = adapter.approvedRecipient(analysisId);
  if (!approved || !['providerId','modelId','sessionId'].every(key => approved[key] === body[key]) ||
      (source.packet.providerId === body.providerId && source.packet.modelId === body.modelId)) {
    return 'recipient_unapproved';
  }
  const original = source.packet;
  const {analysisId:analysis, cellId, sourceId, inputVersion, codeVersion, executionId, kind} = original.attachment;
  const key = {reviewId:body.reviewId, sourceQuestionId:original.questionId, sourceReceiptId:source.receiptId,
    analysisId:analysis, cellId, sourceId, inputVersion, codeVersion, executionId, kind,
    providerId:approved.providerId, modelId:approved.modelId, sessionId:approved.sessionId};
  return {key, question:body.question, source};
}

// Recipient approval and the optional isolated delivery are separate server capabilities.
export async function submitReviewIntent(analysisId, body, authority, delivery) {
  const prepared = prepareReview(analysisId, body, authority);
  if (typeof prepared === 'string') return {status:'unsent', reason:prepared};
  if (typeof delivery?.dispatchReview !== 'function' || typeof delivery.readReviewReply !== 'function') {
    return {status:'unsent', reason:'review_delivery_unconfigured'};
  }
  const {key, question, source} = prepared;
  let receipt;
  try {
    receipt = await waitForProvider(() => delivery.dispatchReview({
      ...key, question, original:{...structuredClone(source.packet), answer:source.answer},
    }));
  } catch { return {status:'unconfirmed'}; }
  if (receipt?.status !== 'sent' || !matchesResultQuestion(key, receipt) ||
      typeof receipt.receiptId !== 'string' || !receipt.receiptId.trim() ||
      receipt.receiptId === source.receiptId) return {status:'unconfirmed'};

  const sent = {...key, status:'sent', receiptId:receipt.receiptId};
  try {
    const reply = await waitForProvider(() => delivery.readReviewReply({...key, receiptId:sent.receiptId}));
    if (reply?.status === 'answered' && matchesResultQuestion(key, reply) &&
        reply.receiptId === sent.receiptId && typeof reply.answer === 'string' && reply.answer.trim()) {
      return {...sent, status:'answered', answer:reply.answer};
    }
  } catch { /* A failed reply lookup preserves the verified review receipt. */ }
  return sent;
}
