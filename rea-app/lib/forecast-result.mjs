// specialistMatch is the accepted output of matchTimeSeriesResponse.
// runBinding must come from the run owner independently of the result.
const identityKeys = ['request_id', 'analysis_id', 'source_id', 'input_version', 'session_id'];
const present = value => typeof value === 'string' && value.trim().length > 0;

export function matchForecastResult(specialistMatch, runBinding, result) {
  if (!present(specialistMatch?.response_id) || result?.kind !== 'engine_result' ||
      result.status !== 'completed' || !present(result.result_id)) return null;

  const runId = runBinding?.engine_run_id;
  if (!present(runId) || result.engine_run_id !== runId) return null;

  const identity = {};
  for (const key of identityKeys) {
    const expected = specialistMatch[key];
    if (!present(expected) || runBinding[key] !== expected || result[key] !== expected) return null;
    identity[key] = expected;
  }
  if (specialistMatch.result_cell_id !== undefined) {
    const cell = specialistMatch.result_cell_id;
    if (!present(cell) || runBinding.result_cell_id !== cell || result.result_cell_id !== cell) return null;
    identity.result_cell_id = cell;
  }
  return { ...identity, engine_run_id: runId, result_id: result.result_id };
}
