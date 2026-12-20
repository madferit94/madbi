import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validRef } from './compare-evidence.mjs';

// Agent chat history on this Mac (the window itself keeps nothing between
// launches). One JSON file per conversation under .data/agent-conversations.
const dir = () => path.resolve('.data/agent-conversations');
const prefsFile = () => path.resolve('.data/agent-prefs.json');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const AGENTS = new Set(['codex', 'claude', 'antigravity']);
const SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{7,79}$/;
const LIMIT = 2 * 1024 * 1024;
const str = (value, max) => typeof value === 'string' && value.length <= max;

async function atomicWrite(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, text, { mode: 0o600 });
  await rename(temp, file);
}

// Notebook cells an answer made (the chat's question → analysis). Only references are kept.
const ROUTE_KINDS = new Set(['single', 'plan', 'revise', 'specialist']);
// A specialist proposal made in the chat: which cell it works on, the settings decided so far, the open question,
// the values shown for approval, and whether it was run. Without these a reopened conversation would fall back to the whole source.
function proposal(a) {
  const out = {};
  if (typeof a.specialistName === 'string' && a.specialistName.length <= 60) out.specialistName = a.specialistName;
  if (a.cell === null || uuid.test(a.cell)) out.cell = a.cell;
  if (a.inputs && typeof a.inputs === 'object' && !Array.isArray(a.inputs)) {
    const inputs = {};
    for (const [k, v] of Object.entries(a.inputs).slice(0, 40)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)) continue;
      if (typeof v === 'number' && Number.isFinite(v)) inputs[k] = v;
      else if (typeof v === 'string' && v.length <= 200) inputs[k] = v;
      else if (Array.isArray(v) && v.length <= 200 && v.every(x => typeof x === 'string' && x.length <= 200)) inputs[k] = [...v];      // a column list: as many as a run takes
    }
    out.inputs = inputs;
  }
  if (Array.isArray(a.missing) && a.missing.length <= 40 && a.missing.every(m => typeof m === 'string' && m.length <= 40)) out.missing = [...a.missing];
  if (typeof a.ask === 'string' && a.ask.length <= 300) out.ask = a.ask;
  if (Array.isArray(a.shown)) out.shown = a.shown.filter(s => s && typeof s.label === 'string' && s.label.length <= 80 && typeof s.value === 'string' && s.value.length <= 8000).slice(0, 30).map(s => ({ label: s.label, value: s.value, ...(s.byDefault === true ? { byDefault: true } : {}) }));
  if (a.ran === true) out.ran = true;
  return out;
}
function validAnalysis(a) {
  if (!a || typeof a !== 'object' || !uuid.test(a.analysisId) || !Array.isArray(a.cells)) return null;
  const lines = (list, max) => (Array.isArray(list) ? list : []).filter(q => str(q, 600) && q).slice(0, max);
  const plan = lines(a.plan, 6);
  return { analysisId: a.analysisId, kind: ROUTE_KINDS.has(a.kind) ? a.kind : null,
    cells: a.cells.filter(c => c && uuid.test(c.id)).slice(0, 12).map(c => ({ id: c.id, ...(c.revised === true ? { revised: true } : {}), ...(['other', 'failed'].includes(c.proposed) ? { proposed: c.proposed } : {}) })),
    plan: plan.length ? plan : null, skipped: lines(a.skipped, 6),
    ...(typeof a.specialist === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(a.specialist) ? { specialist: a.specialist, ...proposal(a) } : {}),
    ...(Array.isArray(a.marks) && a.marks.length <= 6 && a.marks.every(m => ['done', 'skipped', 'failed', 'wait'].includes(m)) ? { marks: [...a.marks] } : {}) };
}

export function validConversation(id, body) {
  if (!uuid.test(id) || !body || typeof body !== 'object' || body.id !== id || !AGENTS.has(body.agent) ||
      !str(body.title, 120) || (body.session != null && !SESSION.test(body.session)) ||
      !Number.isFinite(body.updatedAt) || !Array.isArray(body.turns) || body.turns.length > 400) return null;
  const turns = [];
  for (const turn of body.turns) {
    if (!turn || !['user', 'agent'].includes(turn.role) || !str(turn.text, 200000)) return null;
    turns.push({ role: turn.role, text: turn.text, ...(AGENTS.has(turn.agent) ? { agent: turn.agent } : {}),
      ...(turn.role === 'user' && Number.isSafeInteger(turn.handoff) && turn.handoff > 0 ? { handoff: turn.handoff } : {}),
      ...(turn.role === 'agent' ? { state: ['done', 'error', 'stopped'].includes(turn.state) ? turn.state : 'stopped',
        ...(str(turn.error, 2000) ? { error: turn.error } : {}), ...(validAnalysis(turn.analysis) ? { analysis: validAnalysis(turn.analysis) } : {}) } : { attached: turn.attached === true }),
      ...(str(turn.model, 80) ? { model: turn.model } : {}),
      // The compared metric group this turn was about (see compare-evidence.mjs).
      ...(validRef(turn.compare) ? { compare: validRef(turn.compare) } : {}) });
  }
  const context = body.context && Number.isFinite(body.context.used)
    ? { used: body.context.used, window: Number.isFinite(body.context.window) ? body.context.window : null, model: str(body.context.model, 80) ? body.context.model : null } : null;
  // A conversation may move between agents: each keeps its own CLI session and a count of turns it has seen.
  const sessions = {}, seen = {}, contexts = {};
  for (const agent of AGENTS) {
    if (typeof body.sessions?.[agent] === 'string' && SESSION.test(body.sessions[agent])) sessions[agent] = body.sessions[agent];
    if (Number.isSafeInteger(body.seen?.[agent]) && body.seen[agent] >= 0 && body.seen[agent] <= turns.length) seen[agent] = body.seen[agent];
    const c = body.contexts?.[agent];
    if (c && Number.isFinite(c.used)) contexts[agent] = { used: c.used, window: Number.isFinite(c.window) ? c.window : null, model: str(c.model, 80) ? c.model : null };
  }
  return { id, agent: body.agent, title: body.title, session: body.session ?? null, updatedAt: body.updatedAt, turns,
    ...(body.sessions ? { sessions, seen, contexts } : {}),
    ...(context ? { context } : {}), ...(str(body.carry, 20000) && body.carry ? { carry: body.carry } : {}) };
}

export async function listConversations() {
  let names = [];
  try { names = (await readdir(dir())).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)); } catch { return []; }
  const items = [];
  for (const name of names) {
    try {
      const c = JSON.parse(await readFile(path.join(dir(), name), 'utf8'));
      items.push({ id: c.id, agent: c.agent, title: c.title, updatedAt: c.updatedAt, count: c.turns.length });
    } catch {}
  }
  return items.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 300);
}
export async function readConversation(id) {
  if (!uuid.test(id)) return null;
  try { return JSON.parse(await readFile(path.join(dir(), id + '.json'), 'utf8')); } catch { return null; }
}
export async function saveConversation(id, body) {
  const record = validConversation(id, body);
  if (!record) return null;
  const text = JSON.stringify(record);
  if (text.length > LIMIT) return null;
  await atomicWrite(path.join(dir(), id + '.json'), text);
  return record;
}
export async function deleteConversation(id) {
  if (!uuid.test(id)) return false;
  await rm(path.join(dir(), id + '.json'), { force: true });
  return true;
}

const PREF_KEYS = ['model', 'effort', 'mode'];
export async function readPrefs() {
  try { return JSON.parse(await readFile(prefsFile(), 'utf8')); } catch { return {}; }
}
export async function savePrefs(body) {
  if (!body || typeof body !== 'object') return null;
  const out = {};
  if (AGENTS.has(body.agent)) out.agent = body.agent;
  for (const agent of AGENTS) {
    const value = body[agent];
    if (!value || typeof value !== 'object') continue;
    out[agent] = Object.fromEntries(PREF_KEYS.filter(k => str(value[k], 80)).map(k => [k, value[k]]));
    if (value.boost === true) out[agent].boost = true;
  }
  await atomicWrite(prefsFile(), JSON.stringify(out));
  return out;
}
