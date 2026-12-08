import { weeklyHorizon } from './local-forecast-plan.mjs';
import { existingConnection } from './analyses.js';
import { readAnalysisSource, readColumnUnits } from './source-column-units.server.mjs';

// Only the internal caller supplies the approved plan. Re-read its source and unit.
export async function readLocalForecastSeries(binding, plan) {
  const db = await existingConnection();
  const current = await readAnalysisSource(db, binding.analysis_id);
  if (!current || current.sourceId !== binding.source_id || current.version !== binding.input_version) return null;
  const { time_column_index: time, value_column_index: value, unit, horizon } = plan;
  if (![time,value].every(i => Number.isSafeInteger(i) && i >= 0 && i < current.source.columns.length) ||
      time === value || horizon !== weeklyHorizon) return null;
  const units = await readColumnUnits(db, current.sourceId, current.version);
  if (!units.some(row => row.value_column_index === value && row.unit === unit)) return null;
  const observed = [];
  for (const row of current.source.rows) {
    const raw = row[value];
    // CSV numbers are stored as strings. Never coerce empty, null or Boolean to zero.
    const number = typeof raw === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) ? Number(raw) : raw;
    if (typeof row[time] !== 'string' || !Number.isFinite(number)) return null;
    observed.push({date: row[time], value: number});
  }
  return { ...binding, time_column_index:time, value_column_index:value, unit, horizon, observed };
}
