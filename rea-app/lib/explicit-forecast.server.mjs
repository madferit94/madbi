import { configuredLocalForecastOwners } from './forecast-owners.server.mjs';
export { configureLocalForecastOwners } from './forecast-owners.server.mjs';
import { existingConnection } from './analyses.js';
import { createCurrentRequestReader } from './read-current-unsent-request.server.mjs';
import { snapshotUnsentRequest, matchTimeSeriesResponse } from './time-series-response.mjs';
import { readMatchedDispatch, readSpecialistRecord } from './read-specialist-input.server.mjs';
import { validPlan } from './local-forecast-plan.mjs';
import { runForecastFromOwners } from './specialist-forecast-caller.server.mjs';
import { localEngineWindow } from './local-engine-window.server.mjs';

const held = reason => ({status:'hold', reason});

export async function executeStoredForecast(analysisId, requestId, version) {
  const db = await existingConnection();
  const current = await createCurrentRequestReader(db)({analysis_id:analysisId, id:requestId});
  const row = snapshotUnsentRequest(current?.row);
  if (!row || !version || row.input_version !== version || current.source?.input_version !== version) return held('request_changed');
  if (!row.result_cell_id || !validPlan(row)) return held('missing_plan');
  const owners = configuredLocalForecastOwners();
  if (!owners) return held('owners_unconfigured');
  const matched = await readMatchedDispatch(row, owners.readDispatch);
  if (!matched) return held('dispatch_unverified');
  const reply = await readSpecialistRecord(owners.readReply, Object.freeze(matched.identity));
  if (!matchTimeSeriesResponse(row, matched.dispatch, reply) || reply.decision !== 'suitable' ||
      typeof reply.unit !== 'string' || !reply.unit.trim() || reply.unit !== matched.dispatch.unit) return held('approval_unverified');
  const cell = await db.runAndReadAll("SELECT 1 FROM text_cells WHERE analysis_id=?::UUID AND id=?::UUID AND kind='text'",
    [analysisId,row.result_cell_id]);
  if (!cell.getRowObjects().length) return held('cell_unavailable');

  // Reuse the validated records for this action. The existing caller performs
  // its own checks, uses the server series reader, and deduplicates executions.
  const decision = await runForecastFromOwners(row, { engineRoot: owners.engineRoot,
    readDispatch: () => matched.dispatch, readReply: () => reply });
  return forecastExecutionResponse(decision, decision.status === 'eligible' ? localEngineWindow.read(row) : null);
}

export function forecastExecutionResponse(decision, evidence = decision.forecastEvidence) {
  if (decision.status !== 'eligible' || !decision.result_id || evidence?.result?.result_id !== decision.result_id ||
      !decision.engine_run_id || evidence.result.engine_run_id !== decision.engine_run_id ||
      evidence.binding?.engine_run_id !== decision.engine_run_id) {
    return {status:'unconfirmed'};
  }
  return {status:'completed', resultId:decision.result_id, forecastEvidence:evidence};
}
