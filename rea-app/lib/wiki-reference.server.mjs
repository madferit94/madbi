import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { omwBinary, vaultName } from './wiki.server.mjs';

// Other oh-my-wiki vaults the user chose as read-only references: MadBI reads
// their Markdown pages as extra context for the agent and never writes there.
const NAME = /^[\p{L}\p{N}_ -]{1,80}$/u;
function omw(args) {
  const found = omwBinary();
  if (!found) return Promise.resolve(null);
  return new Promise(resolve => execFile(found.bin, args, { timeout: 15000, maxBuffer: 4 * 1024 * 1024,
    env: { HOME: found.home, PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8' } },
    (error, stdout) => { try { resolve(error ? null : JSON.parse(stdout)); } catch { resolve(null); } }));
}
let cache = { at: 0, list: [] };
// Every registered vault except the one MadBI writes to: name, mode, path, page count.
export async function listVaults() {
  if (Date.now() - cache.at < 60_000) return cache.list;
  const status = await omw(['status']);
  const own = vaultName(), list = [];
  for (const v of status?.vaults ?? []) {
    if (!NAME.test(v.name) || v.name === own) continue;
    const info = await omw(['vault', 'info', v.name]);
    if (!info?.path || info.archived) continue;
    const files = []; await markdownFiles(info.path, files);   // real pages only (index/log are not notes)
    list.push({ name: v.name, mode: info.mode, path: info.path, notes: files.length });
  }
  cache = { at: Date.now(), list };
  return list;
}
export function chosenVaults() {
  try { const names = JSON.parse(readFileSync(path.resolve('.data/settings.json'), 'utf8')).wikiReference;
    return Array.isArray(names) ? names.filter(n => typeof n === 'string' && NAME.test(n)).slice(0, 4) : []; } catch { return []; }
}
async function markdownFiles(dir, out, depth = 0) {
  if (depth > 4 || out.length >= 400) return;
  let entries; try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') || out.length >= 400) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['raw', 'node_modules', 'schemas'].includes(e.name)) await markdownFiles(p, out, depth + 1); }
    else if (e.isFile() && e.name.endsWith('.md') && !/^(index|log|madbi-index|madbi-log)\.md$/.test(e.name)) out.push(p);
  }
}
// Pages of the chosen vaults: { vault, title, tags, body } (front matter read loosely).
export async function referencePages() {
  const chosen = chosenVaults();
  if (!chosen.length) return [];
  const vaults = (await listVaults()).filter(v => chosen.includes(v.name));
  const pages = [];
  for (const v of vaults) {
    const files = []; await markdownFiles(v.path, files);
    for (const file of files) {
      let text; try { text = await readFile(file, 'utf8'); } catch { continue; }
      if (text.length > 200_000) text = text.slice(0, 200_000);
      const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
      const meta = match ? match[1] : '';
      const title = /^title:\s*["']?(.+?)["']?\s*$/m.exec(meta)?.[1] ?? path.basename(file, '.md');
      const tags = (/^tags:\s*\[(.*)\]\s*$/m.exec(meta)?.[1] ?? '').split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean).slice(0, 20);
      const body = (match ? text.slice(match[0].length) : text).trim();
      if (body) pages.push({ vault: v.name, title, tags, body });
    }
  }
  return pages;
}
