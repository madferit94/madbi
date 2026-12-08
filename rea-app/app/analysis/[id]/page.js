import { roundIsVisible } from '../../../lib/round-state.server.mjs';
import { notFound } from 'next/navigation';
import { catalogVersion } from '../../../lib/catalog-version';
import Workspace from '../../Workspace';
import { connection } from '../../../lib/analyses';
import { sources } from '../../../lib/sources';

export default async function AnalysisPage({ params }) {
  const { id } = await params;
  const db = await connection();
  const result = await db.runAndReadAll('SELECT id::VARCHAR AS id, source_id FROM analyses WHERE id = try_cast(? AS UUID)', [id]);
  const record = result.getRowObjects()[0];
  if (!record || !roundIsVisible(record.id)) notFound();
  let source = sources.find(item => item.id === record?.source_id);
  if (record?.source_id.startsWith('csv-')) {
    const snapshot = await db.runAndReadAll(`SELECT csv_snapshot, csv_file FROM
      (SELECT * FROM analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_file WHERE FALSE) WHERE id = ?`, [record.id]);
    const row = snapshot.getRowObjects()[0];
    if (row.csv_snapshot) source = { ...JSON.parse(row.csv_snapshot), id: record.source_id };
    else if (row.csv_file) {
      // Large CSV: the grid shows the stored preview; analysis reads the original file.
      const meta = JSON.parse(row.csv_file);
      source = { id: record.source_id, name: meta.name, columns: meta.columns, rows: meta.preview, large: { rows: meta.rows, bytes: meta.bytes } };
    }
  }
  if (!source) notFound();
  const displayedVersion = source.id === 'csv-' + record.id ? source.id : catalogVersion(source);
  return <Workspace displayedVersion={displayedVersion} key={id} record={record} initialSource={source}/>;
}
