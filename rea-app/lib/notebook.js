import { connection } from './analyses';

export async function notebook(params) {
  const { id } = await params;
  const db = await connection();
  const parent = await db.runAndReadAll('SELECT id FROM analyses WHERE id = try_cast(? AS UUID)', [id]);
  if (!parent.getRows().length) return null;
  await db.run(`CREATE TABLE IF NOT EXISTS text_cells (
    id UUID PRIMARY KEY, analysis_id UUID NOT NULL REFERENCES analyses(id),
    content VARCHAR NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT current_timestamp
  )`);
  await db.run("ALTER TABLE text_cells ADD COLUMN IF NOT EXISTS kind VARCHAR DEFAULT 'text'");
  await db.run('CREATE TABLE IF NOT EXISTS app_cells (cell_id UUID PRIMARY KEY)');
  await db.run('ALTER TABLE app_cells ADD COLUMN IF NOT EXISTS preview_position BIGINT');
  return { db, id };
}

