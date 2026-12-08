import AnalysisPage from '../page';
import FocusSourceCell from './FocusSourceCell';
import PreviewCells from './PreviewCells';
import { previewQuery } from '../../../../lib/preview';
import { chartSource } from '../../../../lib/chart-cells';
import { matchesSettings } from '../../../../lib/chart-settings';
import { columnLabel, countColumn } from '../../../../lib/frequency';
import { countPairs, formatValue } from '../../../../lib/pair-counts';
import { notFound } from 'next/navigation';
import { notebook } from '../../../../lib/notebook';

export const dynamic = 'force-dynamic';

export default async function Preview({ params, searchParams }) {
  const book = await notebook(params);
  if (!book) notFound();
  const { cell } = await searchParams;
  if (cell !== undefined) {
    if (typeof cell !== 'string') notFound();
    // Number all notebook cells before selecting this preview member.
    const saved = await book.db.runAndReadAll(`
      SELECT kind, position FROM (
        SELECT id, kind, row_number() OVER (ORDER BY created_at, id) AS position
        FROM text_cells WHERE analysis_id = ?
      ) ordered JOIN app_cells ON cell_id = ordered.id
      WHERE ordered.id = try_cast(? AS UUID) AND kind IN ('text', 'chart', 'pivot')`, [book.id, cell]);
    const target = saved.getRowObjects()[0];
    if (!target) notFound();
    return <FocusSourceCell kind={target.kind} number={Number(target.position)}>
      <AnalysisPage params={params}/>
    </FocusSourceCell>;
  }

  const result = await book.db.runAndReadAll(previewQuery, [book.id]);
  const rows = result.getRowObjects();
  const current = rows.some(row => row.kind === 'chart' || row.kind === 'pivot') ? await chartSource(book) : null;
  const cells = rows.map(row => {
    if (row.kind === 'text') return row;
    const settings = JSON.parse(row.content);
    const matches = matchesSettings(row.kind, settings, current.source, current.version);
    if (row.kind === 'chart') {
      const title = columnLabel(settings.name, settings.column) + ' — 값별 건수';
      return { id: row.id, kind: 'chart', title,
        groups: matches ? countColumn(current.source.rows, settings.column) : null };
    }
    if (row.kind === 'pivot') {
      const [left, right] = settings.axes;
      const labels = settings.axes.map(axis => columnLabel(axis.name, axis.column));
      const groups = matches ? countPairs(current.source.rows, left.column, right.column)
        .map(({ left, right, count }) => [formatValue(left), formatValue(right), count]) : null;
      return { id: row.id, kind: 'pivot', labels, groups, rowCount: matches ? current.source.rows.length : null };
    }
    throw new Error('지원하지 않는 미리보기 셀 유형입니다.');
  });
  return <main className="app-preview"><section>
    <a href={'/analysis/' + book.id}>노트북으로 돌아가기</a>
    <h1>로컬 앱 미리보기</h1>
    {cells.length === 0 && <p>앱에 추가한 셀이 없습니다.</p>}
    <PreviewCells key={book.id} initialCells={cells} analysisId={book.id}/>
  </section></main>;
}
