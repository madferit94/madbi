import { matchTimeSeriesResponse } from './time-series-response.mjs';
import { matchForecastResult } from './forecast-result.mjs';

// runBinding.response_id is recorded by the run owner when choosing the basis
// for this run. The suitability decision belongs to the matched reply itself.
export function assessForecastUse(request, dispatch, reply, runBinding, result) {
  const specialist = matchTimeSeriesResponse(request, dispatch, reply);
  if (!specialist || reply.decision !== 'suitable' ||
      runBinding?.response_id !== specialist.response_id) return { status: 'hold' };

  const match = matchForecastResult(specialist, runBinding, result);
  if (!match) return { status: 'hold' };
  return { status: 'eligible', ...match, response_id: specialist.response_id };
}
