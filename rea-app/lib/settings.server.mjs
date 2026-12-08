import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { csvFilesDir } from './large-csv.server.mjs';
import { maxBytes, maxRows, maxColumns, maxLargeBytes, maxLargeColumns } from './csv-policy.js';

// App settings kept on this Mac (.data/settings.json), plus read-only facts for the settings panel.
const file = () => path.resolve('.data/settings.json');
import { validDecimals, validCompact } from './number-format.mjs';
import { validPalette } from './chart-colors.mjs';
export const DEFAULTS = { exploreCount: 4, numberDecimals: 'auto', chartCompact: 'k', chartPalette: 'default' };
export async function readSettings() {
  try { return { ...DEFAULTS, ...clean(JSON.parse(await readFile(file(), 'utf8'))) }; } catch { return { ...DEFAULTS }; }
}
function clean(body) {
  const out = {};
  const n = Number(body?.exploreCount);
  if (Number.isInteger(n) && n >= 2 && n <= 5) out.exploreCount = n;
  if (validDecimals(body?.numberDecimals)) out.numberDecimals = body.numberDecimals;
  if (validCompact(body?.chartCompact)) out.chartCompact = body.chartCompact;
  if (validPalette(body?.chartPalette)) out.chartPalette = body.chartPalette;
  // Name of the oh-my-wiki vault the wiki folder belongs to (set when the vault was connected).
  // Read-only reference vaults (omw names), at most 4.
  if (Array.isArray(body?.wikiReference)) out.wikiReference = [...new Set(body.wikiReference.filter(n => typeof n === 'string' && /^[\p{L}\p{N}_ -]{1,80}$/u.test(n)))].slice(0, 4);
  if (typeof body?.wikiVault === 'string' && /^[\p{L}\p{N}_ -]{1,80}$/u.test(body.wikiVault)) out.wikiVault = body.wikiVault;
  return out;
}
export async function saveSettings(body) {
  const next = { ...(await readSettings()), ...clean(body) };
  await mkdir(path.dirname(file()), { recursive: true });
  await writeFile(file() + '.tmp', JSON.stringify(next), { mode: 0o600 });
  await rename(file() + '.tmp', file());
  return next;
}

async function sizeOf(target) {
  let total = 0;
  let entries;
  try { entries = await readdir(target, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(target, e.name);
    if (e.isDirectory()) total += await sizeOf(p);
    else if (e.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}
// Speed caches of large CSVs (<id>.duckdb next to the stored CSV): rebuilt on demand, safe to remove.
async function cacheFiles() {
  try { return (await readdir(csvFilesDir())).filter(n => /^[a-f0-9-]{36}\.duckdb(\.wal)?$/.test(n)).map(n => path.join(csvFilesDir(), n)); } catch { return []; }
}
async function trashFiles() {
  const out = [];
  const root = path.resolve('.data/ai-runs');
  let ids; try { ids = await readdir(root); } catch { return out; }
  for (const id of ids) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    try { for (const n of await readdir(path.join(root, id, 'trash'))) if (/^[a-f0-9-]{36}\.json$/.test(n)) out.push(path.join(root, id, 'trash', n)); } catch {}
  }
  return out;
}
export async function settingsInfo() {
  const caches = await cacheFiles();
  let cacheBytes = 0;
  for (const f of caches) cacheBytes += (await stat(f).catch(() => null))?.size ?? 0;
  let buildId = '';
  try { buildId = (await readFile(path.resolve('.next/BUILD_ID'), 'utf8')).trim(); } catch {}
  return {
    dataDir: path.resolve('.data'), dataBytes: await sizeOf(path.resolve('.data')),
    ...(await import('./wiki.server.mjs')).wikiIndexInfo(),
    cacheCount: caches.filter(f => f.endsWith('.duckdb')).length, cacheBytes,
    trashCount: (await trashFiles()).length, buildId,
    vaults: await (await import('./wiki-reference.server.mjs')).listVaults().catch(() => []),
    limits: { smallBytes: maxBytes, smallRows: maxRows, smallColumns: maxColumns, largeBytes: maxLargeBytes, largeColumns: maxLargeColumns },
  };
}
export async function clearCsvCache() { const files = await cacheFiles(); for (const f of files) await rm(f, { force: true }); return files.length; }
export async function emptyTrash() { const files = await trashFiles(); for (const f of files) await rm(f, { force: true }); return files.length; }
