import { planFields, validPlan } from './local-forecast-plan.mjs';
const present = value => typeof value === 'string' && value.trim().length > 0;

// Capture only primitive identifiers and the original pre-dispatch states.
export function snapshotUnsentRequest(request) {
  if (request?.delivery !== 'not_sent' || request.session_status !== 'disconnected' ||
      request.engine_status !== 'not_run') return null;
  const { id, analysis_id, source_id, input_version, delivery, session_status, engine_status } = request;
  if (![id, analysis_id, source_id, input_version].every(present)) return null;
  const snapshot = { id, analysis_id, source_id, input_version, delivery, session_status, engine_status };
  if (Object.hasOwn(request, 'result_cell_id')) {
    if (!present(request.result_cell_id)) return null;
    snapshot.result_cell_id = request.result_cell_id;
  }
  if (planFields.some(k => Object.hasOwn(request, k))) {
    if (!validPlan(request)) return null;
    for (const field of planFields) snapshot[field] = request[field];
  }
  return Object.freeze(snapshot);
}

// Check the dispatch owner's identifiers before a suitability reply exists.
// A successful match reports correlation only, never consent or delivery.
export function matchSpecialistInput(request, dispatch) {
  const snapshot = snapshotUnsentRequest(request);
  if (!snapshot || dispatch?.status !== 'connected' || dispatch.role !== 'time_series_specialist' ||
      !present(dispatch.chat_session_id) || !present(dispatch.session_id) ||
      dispatch.chat_session_id === dispatch.session_id) return null;

  const identity = {
    request_id: snapshot.id,
    analysis_id: snapshot.analysis_id,
    source_id: snapshot.source_id,
    input_version: snapshot.input_version,
  };
  if (snapshot.result_cell_id) {
    if (!validPlan(snapshot)) return null;
    identity.result_cell_id = snapshot.result_cell_id;
    for (const field of planFields) identity[field] = snapshot[field];
  }
  for (const [key, expected] of Object.entries(identity)) {
    if (dispatch[key] !== expected) return null;
  }
  return { ...identity, session_id: dispatch.session_id };
}

// The caller supplies the dispatch owner's record independently of the reply.
export function matchTimeSeriesResponse(request, dispatch, reply) {
  const input = matchSpecialistInput(request, dispatch);
  if (!input || reply?.status !== 'completed' || reply.kind !== 'suitability' ||
      !present(reply.response_id)) return null;
  for (const [key, expected] of Object.entries(input)) {
    if (reply[key] !== expected) return null;
  }
  return { ...input, response_id: reply.response_id };
}
