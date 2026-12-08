import { assessForecastUse } from './forecast-use.mjs';

function dayNumber(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms / 86400000 : NaN;
}

export function forecastWindowSeries(request, evidence) {
  if (!request || !evidence) return null;
  const { dispatch, reply, binding, result } = evidence;
  if (assessForecastUse(request, dispatch, reply, binding, result).status !== 'eligible' ||
      (Object.hasOwn(result, 'response_id') && result.response_id !== reply.response_id)) return null;

  const { observed, forecast, unit } = result;
  if (!Array.isArray(observed) || !observed.length || !Array.isArray(forecast) || !forecast.length ||
      typeof unit !== 'string' || !unit.trim()) return null;
  let last = -Infinity;
  for (const point of [...observed, ...forecast]) {
    const day = dayNumber(point?.date);
    if (!Number.isFinite(day) || day <= last || !Number.isFinite(point.value)) return null;
    last = day;
  }
  if (forecast.some(p => 'p10' in p || 'p90' in p) &&
      !forecast.every(p => Number.isFinite(p.p10) && Number.isFinite(p.p90) &&
        p.p10 <= p.value && p.value <= p.p90)) return null;
  return { observed, forecast, unit };
}
