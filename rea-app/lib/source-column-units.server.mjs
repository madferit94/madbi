import { catalogVersion } from './catalog-version.js';
import { sources } from './sources.js';

export async function readAnalysisSource(db, id) {
  // Older catalog-only databases may not have the optional CSV snapshot column.
  const result = await db.runAndReadAll(`SELECT source_id, csv_snapshot FROM
    (SELECT * FROM analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot WHERE FALSE)
    WHERE id = try_cast(? AS UUID)`, [id]);
  const [analysis] = result.getRowObjects();
  if (!analysis) return null;
  const sourceId = analysis.source_id;
  const csv = sourceId === 'csv-' + id;
  const source = csv ? JSON.parse(analysis.csv_snapshot) : sources.find(s => s.id === sourceId);
  if (!Array.isArray(source?.columns)) return null;
  const version = csv ? sourceId : catalogVersion(source);
  return { sourceId, version, source };
}

export async function readColumnUnits(db, sourceId, version) {
  const exists = await db.runAndReadAll(`SELECT 1 FROM duckdb_tables() WHERE database_name = current_database()
    AND schema_name = 'main' AND table_name = 'source_column_units'`);
  if (!exists.getRowObjects().length) return [];
  const rows = await db.runAndReadAll(`SELECT source_id, input_version, value_column_index, unit FROM source_column_units
    WHERE source_id = ? AND input_version = ? ORDER BY value_column_index`, [sourceId, version]);
  return rows.getRowObjects();
}
