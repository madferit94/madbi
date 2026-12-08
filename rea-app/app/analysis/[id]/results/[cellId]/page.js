import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { existingConnection } from '../../../../../lib/analyses';
import { chartSource } from '../../../../../lib/chart-cells';
import { matchesSettings } from '../../../../../lib/chart-settings';
import { isAllowedLocalApiHost } from '../../../../../lib/local-api-host.mjs';
import { columnLabel, countColumn } from '../../../../../lib/frequency';
import { countPairs } from '../../../../../lib/pair-counts';
import { FrequencyBars } from '../../../../ColumnFrequency';
import { PairTable } from '../../../../PairFrequency';

export default async function ResultPreview({ params }) {
  if (!isAllowedLocalApiHost((await headers()).get('host'))) notFound();
  const { id, cellId } = await params;
  const db = await existingConnection().catch(error => {
    if (error.code === 'ENOENT') notFound();
    throw error;
  });
  // Older local databases can predate notebook or app membership tables.
  const tables = await db.runAndReadAll(`SELECT table_name FROM duckdb_tables()
    WHERE database_name = current_database() AND schema_name = 'main'
      AND table_name IN ('text_cells', 'app_cells')`);
  if (tables.getRows().length !== 2) notFound();
  const saved = await db.runAndReadAll(`
    SELECT kind, content, position FROM (
      SELECT id, kind, content, row_number() OVER (ORDER BY created_at, id) AS position
      FROM text_cells WHERE analysis_id = try_cast(? AS UUID)
    ) cells JOIN app_cells ON cells.id = cell_id
    WHERE cells.id = try_cast(? AS UUID) AND kind IN ('chart', 'pivot')`, [id, cellId]);
  const cell = saved.getRowObjects()[0];
  if (!cell) notFound();

  const settings = JSON.parse(cell.content);
  const { source, version } = await chartSource({ db, id });
  const matches = matchesSettings(cell.kind, settings, source, version);
  let output;
  if (cell.kind === 'chart') {
    const title = `차트 셀 ${cell.position} · ${columnLabel(settings.name, settings.column)} 값별 행 수`;
    const groups = matches ? countColumn(source.rows, settings.column) : [];
    output = groups.length ? <FrequencyBars title={title} groups={groups}/> :
      <><h2>{title}</h2><p>{matches ? '집계할 데이터 행이 없습니다.' : '저장한 차트의 원본 열을 확인할 수 없습니다.'}</p></>;
  } else {
    const [left, right] = settings.axes;
    const labels = settings.axes.map(axis => columnLabel(axis.name, axis.column));
    const title = `조합표 셀 ${cell.position} · ${labels.join(' × ')}`;
    output = <><h2>{title}</h2>{matches ? <PairTable
      groups={countPairs(source.rows, left.column, right.column)} leftLabel={labels[0]}
      rightLabel={labels[1]} rowCount={source.rows.length} region={title}/> :
      <p>원본이 달라 조합표를 표시할 수 없습니다.</p>}</>;
  }
  return <main className="app-preview"><section>
    <h1>결과 미리보기</h1>{output}
    <a href={`/analysis/${id}`}>노트북으로 돌아가기</a>
  </section></main>;
}
