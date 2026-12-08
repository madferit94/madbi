import { submitReviewIntent } from '../../../../../lib/result-review-intent.server.mjs';
import { resultQuestionProvider } from '../../../../../lib/result-question-provider-source.server.mjs';
import { isolatedReviewDelivery } from '../../../../../lib/isolated-review-delivery-source.server.mjs';

export async function POST(request, {params}) {
  const {id} = await params;
  const body = await request.json().catch(() => null);
  let decision;
  try {
    decision = await submitReviewIntent(id, body, resultQuestionProvider, isolatedReviewDelivery);
    if (isolatedReviewDelivery && (decision.status === 'sent' || decision.status === 'answered')) {
      decision = {...decision, reviewSource: 'isolated-adapter'};
    }
  } catch {
    decision = {status:'unsent', reason:'boundary_unavailable'};
  }
  const status = decision.status === 'unsent' ? ({invalid_intent:400, source_unverified:409, duplicate_intent:409,
    review_limit:429, recipient_unapproved:403}[decision.reason] ?? 503) : 200;
  return Response.json(decision, {status, headers:{'Cache-Control':'no-store'}});
}
