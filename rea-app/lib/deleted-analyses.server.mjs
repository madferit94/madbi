import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Analyses the user deleted from the home list. Nothing is removed from disk: the analysis leaves every list
// (home, search, "기존 원본에서") and can be brought back from ‘지운 분석’. Another analysis that already
// attached it as an extra table keeps working.
const file = () => path.resolve('.data/deleted-analyses.json');
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function deletedAnalyses() {
  let text;
  try { text = readFileSync(file(), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
  const list = JSON.parse(text);
  if (!Array.isArray(list) || list.some(entry => !idPattern.test(entry?.id) || !Number.isFinite(entry.at)))
    throw new Error('지운 분석 기록의 형식이 올바르지 않습니다.');
  return new Map(list.map(({id, at}) => [id, at]));
}
export function setAnalysisDeleted(id, deleted) {
  if (!idPattern.test(String(id ?? ''))) return false;
  const now = deletedAnalyses();
  if (now.has(id) === deleted) return true;
  if (deleted) now.set(id, Date.now()); else now.delete(id);
  mkdirSync(path.dirname(file()), { recursive: true });
  const temp = file() + '.tmp';
  writeFileSync(temp, JSON.stringify([...now].map(([id, at]) => ({ id, at }))), { mode: 0o600 });
  renameSync(temp, file());
  return true;
}
