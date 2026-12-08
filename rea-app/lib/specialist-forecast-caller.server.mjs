import { draftPlan, planFields, validPlan } from './local-forecast-plan.mjs';
import { readMatchedDispatch, readSpecialistRecord } from './read-specialist-input.server.mjs';
import { runSpecialistForecast } from './specialist-forecast-service.server.mjs';
import { snapshotUnsentRequest } from './time-series-response.mjs';
import { readLocalForecastSeries } from './read-local-forecast-series.server.mjs';
import { localEngineWindow } from './local-engine-window.server.mjs';
import { createDispatchRecordReader } from './dispatch-record-reader.server.mjs';

// The draft chooses a destination; only the independently supplied request
// and owner records can establish the service's prerequisites.
export function runForecastForDraft(draft, request, owners) {
  const original = snapshotUnsentRequest(request);
  const plan = draft && draftPlan(draft);
  if (!original || !draft || !validPlan(plan) || planFields.some(k => plan[k] !== original[k]) || typeof draft.result_cell_id !== 'string' || !draft.result_cell_id.trim() ||
      ['id', 'analysis_id', 'source_id', 'input_version'].some(key => draft[key] !== original[key]) ||
      ((owners?.engineRoot !== undefined || owners?.readSeries !== undefined) && original.result_cell_id !== draft.result_cell_id) ||
      (original.result_cell_id && original.result_cell_id !== draft.result_cell_id)) {
    return Promise.resolve({ status: 'hold' });
  }
  return runForecastFromOwners({ ...original, result_cell_id: draft.result_cell_id }, owners);
}

// Internal server entry. Dependencies are supplied by the trusted composition site.
export async function runForecastFromOwners(request, {
  dispatchRecords, readDispatch = createDispatchRecordReader(dispatchRecords), readReply, executeEngine, engineRoot, readSeries,
} = {}) {
  if (engineRoot !== undefined || readSeries !== undefined) {
    return localEngineWindow.run(request, { readDispatch, readReply, readSeries: readSeries ?? readLocalForecastSeries, engineRoot });
  }
  if (![readDispatch, readReply, executeEngine].every(fn => typeof fn === 'function')) {
    return { status: 'hold' };
  }
  const original = snapshotUnsentRequest(request);
  const matched = await readMatchedDispatch(original, readDispatch);
  if (!matched) return { status: 'hold' };
  const reply = await readSpecialistRecord(readReply, Object.freeze(matched.identity));
  if (!reply) return { status: 'hold' };
  return runSpecialistForecast(original, matched.dispatch, reply, executeEngine);
}
