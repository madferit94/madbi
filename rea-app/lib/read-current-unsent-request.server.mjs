import { records, optionalResultCell } from './time-series-records.js';
import { catalogVersion } from './catalog-version.js';
import { sources } from './sources.js';

// csv_snapshot is added lazily by CSV import. The empty branch supplies its
// nullable type on older catalog-only databases without a migration.
const sql = `WITH requested AS (
  ${records} AND r.id = try_cast(? AS UUID)
), current_analyses AS (
  SELECT * FROM analyses
  UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot WHERE FALSE
)
SELECT q.*, a.source_id AS current_id,
  CASE WHEN a.source_id = 'csv-' || a.id::VARCHAR
       THEN CASE WHEN a.csv_snapshot IS NOT NULL THEN a.source_id END
       ELSE c.version END AS current_version
FROM requested q
JOIN current_analyses a ON a.id = q.analysis_id::UUID AND a.source_id = q.source_id
LEFT JOIN (SELECT key AS id, json_extract_string(value, '$') AS version FROM json_each(?)) c
  ON c.id = a.source_id`;

export function createCurrentRequestReader(connection, catalog = sources) {
  return async ({ analysis_id, id }) => {
    // Bind the in-process catalog versions to this statement before yielding.
    const versions = Object.fromEntries(catalog.map(source => [source.id, catalogVersion(source)]));
    const result = await connection.runAndReadAll(sql, [analysis_id, id, JSON.stringify(versions)]);
    const [record] = result.getRowObjects();
    if (!record) return null;
    const { current_id, current_version, ...row } = record;
    return { row: optionalResultCell(row), source: current_version == null ? null : { id: current_id, input_version: current_version } };
  };
}
