import { planFields } from './local-forecast-plan.mjs';
export const records = `SELECT r.id::VARCHAR AS id, r.analysis_id::VARCHAR AS analysis_id, r.source_id,
  CASE WHEN r.source_id = 'csv-' || r.analysis_id::VARCHAR THEN r.source_id
       ELSE r.catalog_version END AS input_version,
  r.result_cell_id::VARCHAR AS result_cell_id, r.time_column_index, r.value_column_index, r.horizon, r.delivery, r.session_status, r.engine_status,
  strftime(make_timestamp(epoch_us(r.recorded_at)), '%Y-%m-%d %H:%M:%S.%f UTC') AS recorded_at
  FROM (SELECT * FROM time_series_requests UNION ALL BY NAME SELECT NULL::UUID AS result_cell_id, NULL::INTEGER AS time_column_index, NULL::INTEGER AS value_column_index, NULL::INTEGER AS horizon WHERE FALSE) r
  JOIN analyses a ON a.id = r.analysis_id AND a.source_id = r.source_id
  WHERE a.id = try_cast(? AS UUID)`;

// Preserve the original wire shape for previously unbound rows.
export function optionalResultCell(row) {
  const record = { ...row };
  for (const field of ['result_cell_id', ...planFields]) {
    if (record[field] === null) delete record[field];
  }
  return record;
}
