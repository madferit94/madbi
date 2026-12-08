import { randomUUID } from 'node:crypto';
import { snapshotUnsentRequest, matchTimeSeriesResponse } from './time-series-response.mjs';
import { forecastWindowSeries } from './forecast-window.mjs';
import { assessForecastUse } from './forecast-use.mjs';

// A store instance owns one process-local deduplication domain.
export function createForecastRunStore() {
  const records = new Map();
  const key = (requestId, responseId) => JSON.stringify([requestId, responseId]);
  return {
    start(binding) {
      const id = key(binding.request_id, binding.response_id);
      if (records.has(id)) return false;
      records.set(id, Object.freeze({ binding, status: 'running' }));
      return true;
    },
    finish(binding, status, resultId = null) {
      const id = key(binding.request_id, binding.response_id);
      const current = records.get(id);
      if (current?.binding !== binding || current.status !== 'running') {
        throw new Error('forecast run ownership mismatch');
      }
      records.set(id, Object.freeze({ binding, status, result_id: resultId }));
    },
    get(requestId, responseId) {
      return records.get(key(requestId, responseId));
    },
  };
}

const processStore = createForecastRunStore();

// Trusted server callers supply the dispatch owner's record, the separate reply,
// and an engine adapter. There is deliberately no default transport.
export async function runSpecialistForecast(request, dispatch, reply, executeEngine, store = processStore) {
  const original = snapshotUnsentRequest(request);
  const sent = { ...dispatch };
  const received = { ...reply };
  const specialist = matchTimeSeriesResponse(original, sent, received);
  if (!specialist || received.decision !== 'suitable' || typeof executeEngine !== 'function') {
    return { status: 'hold' };
  }

  // Allocate the binding before execution, independently of the returned result.
  const binding = Object.freeze({ ...specialist, engine_run_id: randomUUID() });
  if (!store.start(binding)) return { status: 'hold' };
  try {
    const result = await executeEngine(binding);
    const conflictingReply = result && Object.hasOwn(result, 'response_id') &&
      result.response_id !== binding.response_id;
    const decision = conflictingReply ? { status: 'hold' } :
      assessForecastUse(original, sent, received, binding, result);
    if (decision.status !== 'eligible') {
      store.finish(binding, 'unconfirmed');
      return decision;
    }
    store.finish(binding, 'completed', decision.result_id);
    const accepted = { ...decision, result };
    if (!received.unit || received.unit !== sent.unit ||
        result.unit !== received.unit) return accepted;

    const { response_id, ...identity } = specialist;
    const evidence = {
      dispatch: { ...identity, role: sent.role, status: sent.status, chat_session_id: sent.chat_session_id },
      reply: { ...identity, response_id, status: received.status, kind: received.kind, decision: received.decision },
      binding, result,
    };
    if (forecastWindowSeries(original, evidence)) accepted.forecastEvidence = evidence;
    return accepted;
  } catch (error) {
    // An adapter exception cannot establish whether the engine actually ran.
    store.finish(binding, 'unconfirmed');
    throw error;
  }
}
