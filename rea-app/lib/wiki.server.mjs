import { contentKey, evidenceFor, hasEvidence } from './wiki-evidence.server.mjs';
import { mkdir, readFile, readdir, rename, rm, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

// MadBI wiki: plain Markdown pages with a small front matter, laid out like an
// oh-my-wiki vault (wiki/<slug>.md, index.md, log.md) so the folder can be
// opened in Obsidian or registered with omw. Agents read the relevant pages as
// context; analysis cells can be saved here.
export const TYPES = ['concept', 'metric', 'analysis', 'note'];
export const TYPE_LABEL = { concept: '개념', metric: '지표 정의', analysis: '분석 기록', note: '메모' };
const root = () => process.env.MADBI_WIKI_DIR || path.resolve('../wiki');
// Inside an oh-my-wiki vault (the folder has wiki/madbi/), MadBI keeps to its own
// subfolder: pages in wiki/madbi/, with its index and log beside them, so omw's
// own wiki/index.md, wiki/log.md and typed folders are never touched.
const inVault = () => existsSync(path.join(root(), 'wiki', 'madbi'));
const pages = () => inVault() ? path.join(root(), 'wiki', 'madbi') : path.join(root(), 'wiki');
const indexFile = () => inVault() ? path.join(pages(), 'madbi-index.md') : path.join(root(), 'index.md');
const logFile = () => inVault() ? path.join(pages(), 'madbi-log.md') : path.join(root(), 'log.md');
const RESERVED = new Set(['index', 'log', 'madbi-index', 'madbi-log']);

// When the wiki lives in an oh-my-wiki vault (settings: wikiVault = its omw name),
// tell omw to re-scan it a few seconds after a save or delete, so the page shows
// up in omw search without a manual reindex. Keep the outcome beside the app's
// settings. A vault rename or a different wiki folder gets its own status.
const indexFilePath = () => path.resolve('.data/wiki-index-status.json');
const indexState = (globalThis.__madbiWikiIndex ??= {last: null, timer: null, full: false, queued: 0, queue: Promise.resolve()});
const runFile = promisify(execFile);
function wikiDir() {
  try { return realpathSync(root()); } catch { return path.resolve(root()); }
}
export function lastIndex(dir = wikiDir(), vault = vaultName()) {
  let record = indexState.last;
  if (!record) {
    try { record = JSON.parse(readFileSync(indexFilePath(), 'utf8')); } catch { return null; }
  }
  if (record?.dir !== dir || record.vault !== vault || !Number.isFinite(record.at) ||
      typeof record.ok !== 'boolean' || typeof record.reason !== 'string') return null;
  return {at: record.at, ok: record.ok, reason: record.reason};
}
export function wikiIndexInfo() {
  const dir = wikiDir(), vault = vaultName(), managed = inVault();
  return {wikiDir: dir, wikiVault: vault, wikiInVault: managed,
    wikiIndex: managed ? lastIndex(dir, vault) : null, wikiIndexPending: managed && Boolean(indexState.timer || indexState.queued)};
}
function recordIndex(dir, vault, ok, reason = '') {
  const record = {dir, vault, at: Date.now(), ok, reason};
  indexState.last = record;
  const file = indexFilePath(), temp = file + '.' + process.pid + '.tmp';
  try {
    mkdirSync(path.dirname(file), {recursive: true});
    writeFileSync(temp, JSON.stringify(record), {mode: 0o600});
    renameSync(temp, file);
  } catch (error) { console.warn('MadBI 색인 결과 저장 실패', error.message); }
}
export function omwBinary() {
  const home = os.userInfo().homedir;   // the server's HOME is the app's own folder, not the user's
  const found = ['Library/Python/3.13/bin/omw', 'Library/Python/3.12/bin/omw', 'Library/Python/3.11/bin/omw', '.local/bin/omw']
    .map(p => path.join(home, p)).concat(['/opt/homebrew/bin/omw', '/usr/local/bin/omw']).find(p => existsSync(p));
  return found ? { bin: found, home } : null;
}
export function vaultName() {
  try { const name = JSON.parse(readFileSync(path.resolve('.data/settings.json'), 'utf8')).wikiVault;
    return typeof name === 'string' && /^[\p{L}\p{N}_ -]{1,80}$/u.test(name) ? name : null; } catch { return null; }
}
async function reindex() {
  if (!inVault()) return;
  const dir = wikiDir(), vault = vaultName(), full = indexState.full;
  indexState.full = false;
  try {
    if (!vault) throw Error('연결된 볼트 이름이 설정에 없습니다');
    const omw = omwBinary();
    if (!omw) throw Error('omw 프로그램을 찾지 못했습니다');
    await runFile(omw.bin, ['reindex', '--vault', vault, ...(full ? ['--full'] : [])], {timeout: 60000,
      env: {HOME: omw.home, PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8'}});
    recordIndex(dir, vault, true);
  } catch (error) {
    indexState.full ||= full;
    const reason = (String(error.stderr || '').trim() || error.message).split('\n').at(-1).slice(0, 200);
    recordIndex(dir, vault, false, reason);
  }
}
function reindexSoon(full = false) {
  if (!inVault()) return;
  indexState.full ||= full; // A delete or rename requires a full rescan.
  clearTimeout(indexState.timer);
  indexState.timer = setTimeout(() => {
    indexState.timer = null;
    indexState.queued++;
    indexState.queue = indexState.queue.then(reindex).finally(() => { indexState.queued--; });
  }, 3000);
}
const SLUG = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}$/u;

export function slugify(title) {
  const slug = String(title ?? '').normalize('NFC').trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || 'page-' + Date.now().toString(36);
}

function frontMatter(page) {
  const list = v => '[' + v.map(t => JSON.stringify(t)).join(', ') + ']';
  return ['---', `title: ${JSON.stringify(page.title)}`, `type: ${page.type}`, `tags: ${list(page.tags)}`,
    `updated: ${new Date(page.updated).toISOString()}`, ...(page.review ? [`review: ${JSON.stringify(page.review)}`] : []), ...(page.source ? [`source: ${JSON.stringify(page.source)}`] : []), '---', ''].join('\n');
}
function parse(slug, text) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const meta = {};
  if (match) for (const line of match[1].split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const key = line.slice(0, at).trim(), raw = line.slice(at + 1).trim();
    try { meta[key] = JSON.parse(raw); } catch { meta[key] = raw; }
  }
  const body = match ? text.slice(match[0].length) : text;
  return { slug, title: String(meta.title || slug), type: TYPES.includes(meta.type) ? meta.type : 'note',
    tags: Array.isArray(meta.tags) ? meta.tags.map(String).slice(0, 20) : [], updated: Date.parse(meta.updated) || 0,
    review: meta.review ?? null, source: typeof meta.source === 'string' ? meta.source : null, body };
}

async function assess(page, full = false) {
  if (!page || !hasEvidence(page.source)) return page;
  const evidence = await evidenceFor(page.source).catch(()=>null);
  const status = !evidence || evidence.changed || (page.review?.key && page.review.key !== evidence.key) ? '오래됨'
    : page.review?.approved === contentKey(page) ? '승인됨' : '미검증';
  return {...page, status, ...(full ? {evidence, revision:contentKey(page)} : {})};
}

export async function listPages() {
  let names = [];
  try { names = (await readdir(pages())).filter(n => n.endsWith('.md')); } catch { return []; }
  const out = [];
  for (const name of names) {
    const slug = name.slice(0, -3);
    if (!SLUG.test(slug) || RESERVED.has(slug)) continue;
    try { out.push(parse(slug, await readFile(path.join(pages(), name), 'utf8'))); } catch {}
  }
  return Promise.all(out.sort((a, b) => b.updated - a.updated).map(p=>assess(p)));
}
export async function readPage(slug) {
  if (!SLUG.test(slug) || RESERVED.has(slug)) return null;
  try { return await assess(parse(slug, await readFile(path.join(pages(), slug + '.md'), 'utf8')),true); } catch { return null; }
}

async function writeIndex() {
  const all = await listPages();
  const lines = ['# MadBI 위키', ''];
  for (const type of TYPES) {
    const group = all.filter(p => p.type === type);
    if (!group.length) continue;
    lines.push(`## ${TYPE_LABEL[type]}`, ...group.map(p => `- [[${p.slug}|${p.title}]]`), '');
  }
  await writeFile(indexFile(), lines.join('\n'));
}

let pending = Promise.resolve();
function serialize(fn) {
  const result = pending.then(fn);
  pending = result.catch(()=>{});
  return result;
}
export function savePage(input, previousSlug) { return serialize(()=>writePage(input,previousSlug)); }
export function approvePage(slug, input) {
  return serialize(async()=>{
    const old = await readPage(slug);
    if (!old?.evidence || old.status === '오래됨' || old.evidence.key !== input.key || old.revision !== input.revision)
      throw Object.assign(Error('근거 또는 문서가 달라졌습니다. 다시 열어 확인해 주세요.'),{user:true});
    return writePage(old,slug,{key:old.evidence.key,approved:old.revision});
  });
}
async function writePage({ slug, title, type, tags, body, source }, previousSlug, approval) {
  const old = previousSlug && await readPage(previousSlug);
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || typeof body !== 'string' || body.length > 200_000)
    throw Object.assign(Error('제목과 내용을 확인해 주세요.'), { user: true });
  const page = { slug: slug && SLUG.test(slug) && !RESERVED.has(slug) ? slug : slugify(title), title: title.trim(), type: TYPES.includes(type) ? type : 'note',
    tags: Array.isArray(tags) ? tags.map(t => String(t).trim()).filter(Boolean).slice(0, 20) : [], updated: Date.now(),
    source: old?.source ?? (typeof source === 'string' ? source.slice(0, 300) : null) };
  if (hasEvidence(page.source)) {
    const live = await evidenceFor(page.source).catch(()=>null);
    if (approval && live?.key !== approval.key) throw Object.assign(Error('검토 중 근거가 변경되었습니다.'),{user:true});
    page.review = approval ?? {key:old?.review?.key ?? live?.key ?? 'missing'};
  }
  if (RESERVED.has(page.slug)) page.slug += '-page';   // a page titled “index”/“log” must not take the index or log file
  await mkdir(pages(), { recursive: true });
  if (!previousSlug && await readPage(page.slug)) page.slug = page.slug.slice(0, 70) + '-' + Date.now().toString(36).slice(-4);
  const file = path.join(pages(), page.slug + '.md');
  await writeFile(file + '.tmp', frontMatter(page) + body.replace(/\r\n/g, '\n'), { mode: 0o600 });
  await rename(file + '.tmp', file);
  if (previousSlug && previousSlug !== page.slug && SLUG.test(previousSlug) && !RESERVED.has(previousSlug)) await rm(path.join(pages(), previousSlug + '.md'), { force: true });
  await appendFile(logFile(), `- ${new Date().toISOString()} 저장 [[${page.slug}]] ${page.title}\n`);
  await writeIndex();
  reindexSoon(Boolean(previousSlug && previousSlug !== page.slug));
  return assess({ ...page, body },true);
}
export function deletePage(slug) { return serialize(()=>removePage(slug)); }
async function removePage(slug) {
  if (!SLUG.test(slug) || RESERVED.has(slug)) return false;
  await rm(path.join(pages(), slug + '.md'), { force: true });
  await appendFile(logFile(), `- ${new Date().toISOString()} 삭제 [[${slug}]]\n`).catch(() => {});
  await writeIndex().catch(() => {});
  reindexSoon(true);
  return true;
}

// Pages to hand an agent: every metric definition (short), plus the pages
// whose words overlap the question most. Bounded so the prompt stays small.
const words = text => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);
export async function contextFor(question, { columns = [], limit = 6000 } = {}) {
  // Own pages, plus pages of the read-only reference vaults chosen in settings.
  const { referencePages } = await import('./wiki-reference.server.mjs');
  const reference = (await referencePages().catch(() => [])).map(r => ({ ...r, type: 'reference', slug: null }));
  const all = [...(await listPages()).filter(p=>!p.status || p.status === '승인됨'), ...reference];
  if (!all.length) return { text: '', used: [] };
  const want = words(question + ' ' + columns.join(' '));
  const scored = all.map(p => {
    const have = words(p.title + ' ' + p.tags.join(' ') + ' ' + p.body);
    let score = 0;
    for (const w of want) if (have.has(w)) score += p.title.toLowerCase().includes(w) ? 3 : 1;
    if (p.type === 'metric') score += 2;
    return { p, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const used = [];
  let text = '';
  for (const { p } of scored) {
    const kind = p.vault ? `참고 볼트 ‘${p.vault}’` : TYPE_LABEL[p.type];
    const block = `### ${p.title} (${kind}${p.tags.length ? ', ' + p.tags.join(', ') : ''})\n${p.body.trim().slice(0, 1800)}\n\n`;
    if (text.length + block.length > limit) continue;
    text += block; used.push({ slug: p.slug, title: p.title, ...(p.vault ? { vault: p.vault } : {}) });
    if (used.length >= 6) break;
  }
  return { text, used };
}
