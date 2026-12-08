import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { activeJob } from './analysis-jobs.server.mjs';

// Named versions of an analysis notebook: the cells (with their results, charts,
// table tools and explanations), cell order, dashboard selection, parameters,
// source filters and extra tables. The source file itself is not copied: it does
// not change within an analysis (a new file makes a new round).
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SETTINGS = ['order.json', 'dashboard.json', 'params.json', 'filters.json', 'tables.json'];
const LIMIT = 60;
const runsDir = id => path.resolve('.data/ai-runs', id);
const snapsDir = id => path.join(runsDir(id), 'snapshots');
const bad = message => Object.assign(Error(message), { user: true });
const cellFile = name => /^[0-9a-f-]{36}\.json$/.test(name);

async function notebookFiles(dir) {
  try { return (await readdir(dir)).filter(n => cellFile(n) || SETTINGS.includes(n)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
async function summary(dir, names) {
  const titles = []; let cells = 0, notes = 0;
  for (const name of names.filter(cellFile)) {
    try {
      const run = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
      if (run.kind === 'note') notes++; else { cells++; if (titles.length < 6) titles.push(String(run.title ?? '').slice(0, 60)); }
    } catch {}
  }
  return { cells, notes, titles };
}

export async function listSnapshots(analysisId) {
  if (!uuid.test(analysisId)) return [];
  let ids = [];
  try { ids = (await readdir(snapsDir(analysisId))).filter(n => uuid.test(n)); } catch { return []; }
  const out = [];
  for (const id of ids) {
    try { out.push(JSON.parse(await readFile(path.join(snapsDir(analysisId), id, 'meta.json'), 'utf8'))); } catch {}
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createSnapshot(analysisId, { name = '', auto = false, replacedBy = null } = {}) {
  if (!uuid.test(analysisId)) throw bad('분석 ID를 확인해 주세요.');
  const label = String(name ?? '').trim().slice(0, 80);
  const names = await notebookFiles(runsDir(analysisId));
  if (!names.some(cellFile) && !auto) throw bad('저장할 셀이 없습니다.');
  const existing = await listSnapshots(analysisId);
  // Keep the newest versions: automatic ones go first when the limit is reached.
  if (existing.length >= LIMIT) {
    const victim = [...existing].reverse().find(s => s.auto) ?? existing.at(-1);
    await rm(path.join(snapsDir(analysisId), victim.id), { recursive: true, force: true });
  }
  const id = randomUUID(), dir = path.join(snapsDir(analysisId), id), temp = dir + '.part';
  await mkdir(temp, { recursive: true, mode: 0o700 });
  for (const n of names) await copyFile(path.join(runsDir(analysisId), n), path.join(temp, n));
  const meta = { id, name: label || (auto ? '자동 저장' : '이름 없는 버전'), auto: Boolean(auto), createdAt: Date.now(),
    ...(replacedBy ? { replacedBy: String(replacedBy).slice(0, 80) } : {}), ...(await summary(temp, names)) };
  await writeFile(path.join(temp, 'meta.json'), JSON.stringify(meta), { mode: 0o600 });
  await rename(temp, dir);
  return meta;
}

// Restore replaces the notebook with the version. The state just before is saved first,
// so a restore can itself be undone from the same list.
export async function restoreSnapshot(analysisId, snapshotId) {
  if (!uuid.test(analysisId) || !uuid.test(snapshotId)) throw bad('버전을 확인해 주세요.');
  if (activeJob(analysisId).job) throw bad('이 분석에서 작업이 진행 중입니다. 끝난 뒤 복원해 주세요.');
  const source = path.join(snapsDir(analysisId), snapshotId);
  let meta;
  try { meta = JSON.parse(await readFile(path.join(source, 'meta.json'), 'utf8')); } catch { throw bad('버전을 찾을 수 없습니다.'); }
  const before = await createSnapshot(analysisId, { name: '복원 전 자동 저장', auto: true, replacedBy: meta.name });
  const dir = runsDir(analysisId), staging = path.join(dir, '.restoring-' + randomUUID());
  await mkdir(staging, { recursive: true });
  try {
    const incoming = await notebookFiles(source);
    for (const n of incoming) await copyFile(path.join(source, n), path.join(staging, n));
    for (const n of await notebookFiles(dir)) await rm(path.join(dir, n), { force: true });
    for (const n of incoming) await rename(path.join(staging, n), path.join(dir, n));
  } finally { await rm(staging, { recursive: true, force: true }); }
  return { restored: meta, before };
}

export async function deleteSnapshot(analysisId, snapshotId) {
  if (!uuid.test(analysisId) || !uuid.test(snapshotId)) throw bad('버전을 확인해 주세요.');
  await rm(path.join(snapsDir(analysisId), snapshotId), { recursive: true, force: true });
  return true;
}
