import { catalogVersion } from './catalog-version';
import { matchesSettings, normalizeSettings } from './chart-settings';
import { sources } from './sources';

export async function chartSource(book) {
  const row = (await book.db.runAndReadAll('SELECT source_id FROM analyses WHERE id = ?', [book.id])).getRowObjects()[0];
  if (row.source_id === 'csv-' + book.id) {
    const snapshot = await book.db.runAndReadAll('SELECT csv_snapshot FROM analyses WHERE id = ?', [book.id]);
    const source = JSON.parse(snapshot.getRowObjects()[0].csv_snapshot);
    return { source: { id: row.source_id, columns: source.columns, rows: source.rows }, version: row.source_id, hasRows: Boolean(source.rows?.length) };
  }
  const source = sources.find(item => item.id === row.source_id);
  return { source, version: source && catalogVersion(source), hasRows: Boolean(source?.rows.length) };
}

export async function notebookCells(book, rows) {
  if (!rows.some(row => ['chart', 'pivot'].includes(row.kind))) return rows;
  const { source, version } = await chartSource(book);
  return rows.map(row => {
    if (!['chart', 'pivot'].includes(row.kind)) return row;
    const settings = JSON.parse(row.content);
    return { id: row.id, kind: row.kind, created: row.created, settings, included: row.included,
      sourceMatches: matchesSettings(row.kind, settings, source, version) };
  });
}

export async function saveConfiguredCell(book, cell) {
  const settings = normalizeSettings(cell.kind, cell.settings);
  if (!settings) return Response.json({ outcome: 'conflict' }, { status: 409 });
  const content = JSON.stringify(settings);
  const select = 'SELECT id::VARCHAR AS id, kind, content, created_at::VARCHAR AS created FROM text_cells WHERE id = ? AND analysis_id = ?';
  const lookup = async () => (await book.db.runAndReadAll(select, [cell.id, book.id])).getRowObjects()[0];
  let row = await lookup();
  const { source, version: currentVersion, hasRows } = await chartSource(book);
  const matches = matchesSettings(cell.kind, settings, source, currentVersion);
  let outcome = 'restored';
  if (!row) {
    const occupied = await book.db.runAndReadAll('SELECT 1 FROM text_cells WHERE id = ? AND analysis_id <> ?', [cell.id, book.id]);
    if (occupied.getRows().length) return Response.json({ outcome: 'conflict' }, { status: 409 });
    if (!matches || !hasRows) return Response.json({ outcome: 'source-changed' }, { status: 409 });
    // Store the entire immutable configuration in the cell row's content field.
    const inserted = await book.db.runAndReadAll(
      "INSERT INTO text_cells (id, analysis_id, kind, content) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
      [cell.id, book.id, cell.kind, content]);
    if (inserted.getRows().length) outcome = 'created';
    row = await lookup();
  }
  if (row?.kind !== cell.kind || row.content !== content) {
    return Response.json({ outcome: 'conflict' }, { status: 409 });
  }
  return Response.json({ outcome, cell: { id: row.id, kind: row.kind, created: row.created, settings, sourceMatches: matches } });
}
