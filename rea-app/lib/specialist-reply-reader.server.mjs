import { readMatchedDispatch, readSpecialistRecord } from './read-specialist-input.server.mjs';
import { matchTimeSeriesResponse, snapshotUnsentRequest } from './time-series-response.mjs';

// readReceived belongs to the independent receiver and only looks up existing records.
export function createSpecialistReplyReader({readCurrent, readDispatch, readReceived} = {}) {
  if (![readCurrent, readDispatch, readReceived].every(fn => typeof fn === 'function')) return undefined;

  return async function readReply(identity) {
    if (!identity?.result_cell_id || !identity.session_id) return null;
    const key = {...identity};
    const current = await readSpecialistRecord(readCurrent, {analysis_id:key.analysis_id, id:key.request_id});
    const request = snapshotUnsentRequest(current?.row);
    if (!request || request.id !== key.request_id || request.analysis_id !== key.analysis_id ||
        request.source_id !== key.source_id || request.input_version !== key.input_version ||
        current.source?.id !== key.source_id || current.source.input_version !== key.input_version ||
        request.result_cell_id !== key.result_cell_id) return null;

    const matched = await readMatchedDispatch(request, readDispatch);
    if (!matched || typeof matched.dispatch.receipt_id !== 'string' || !matched.dispatch.receipt_id.trim() ||
        !Object.entries(matched.identity).every(([field, value]) => key[field] === value)) return null;
    const received = await readSpecialistRecord(readReceived, Object.freeze(matched.identity));
    if (!received) return null;
    const reply = {...received};
    return matchTimeSeriesResponse(request, matched.dispatch, reply) ? Object.freeze(reply) : null;
  };
}
