import { existingConnection } from '../../../../../lib/analyses';
import { assessResultIntent } from '../../../../../lib/result-intent.server.mjs';

import { resultQuestionProvider } from '../../../../../lib/result-question-provider-source.server.mjs';
import { deliverResultQuestion } from '../../../../../lib/result-question-provider.server.mjs';

import { retainReviewSource } from '../../../../../lib/result-review-intent.server.mjs';

export async function POST(request, {params}) {
  const packet = await request.json().catch(() => null);
  const {id} = await params;
  let decision;
  try {
    const reason = await assessResultIntent(await existingConnection(), id, packet);
    decision = reason === 'accepted' ? await deliverResultQuestion(packet, resultQuestionProvider) : {status:'unsent', reason};
    if (decision.status === 'answered') retainReviewSource(packet, decision);
  } catch { decision = {status:'unsent', reason:'boundary_unavailable'}; }
  const status = {recipient_unapproved:403, invalid_intent:400, stale_attachment:409, duplicate_intent:409,
    provider_unconfigured:503, boundary_unavailable:503}[decision.reason] ?? 200;
  return Response.json(decision, {status, headers:{'Cache-Control':'no-store'}});
}
