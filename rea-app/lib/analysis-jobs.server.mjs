// Analyses that are running right now, per analysis id. A run keeps going on
// the server when the window moves to another screen; the screen asks here what
// is still running when it comes back. In memory only (gone when the app quits).
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const jobs = (globalThis.__madbiJobs ??= new Map());
// What was asked is also written next to the analysis's cells while it runs, so a
// request cut off by quitting the app can be offered again on the next launch.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const noteFile = id => path.resolve('.data/ai-runs', id, 'pending-job.json');
function writeNote(id, job, request) {
  if (!uuid.test(id)) return;
  try { mkdirSync(path.dirname(noteFile(id)), { recursive: true });
    writeFileSync(noteFile(id), JSON.stringify({ kind: job.kind, question: String(request.question ?? job.question).slice(0, 2000), agent: job.agent, startedAt: job.startedAt, request }), { mode: 0o600 }); } catch {}
}
function removeNote(id) { if (uuid.test(id)) try { rmSync(noteFile(id), { force: true }); } catch {} }
// A note without a running job was left by an earlier launch of the app.
function interrupted(id) {
  if (!uuid.test(id) || jobs.has(id)) return null;
  try { const note = JSON.parse(readFileSync(noteFile(id), 'utf8'));
    return ['analyze', 'explore', 'converse'].includes(note.kind) ? { kind: note.kind, question: String(note.question ?? '').slice(0, 2000), agent: note.agent, startedAt: note.startedAt, request: note.request ?? {} } : null; } catch { return null; }
}
const recent = (globalThis.__madbiJobResults ??= new Map());   // last failure per analysis, for a few minutes
const view = job => job && { id: job.id, kind: job.kind, question: job.question, agent: job.agent, startedAt: job.startedAt,
  status: job.status, plan: job.plan, questions: job.questions, done: job.done, stopping: job.cancelled };

export class Cancelled extends Error { constructor() { super('사용자가 중단했습니다.'); this.user = true; this.cancelled = true; } }

// Returns the job, or null when this analysis already has one running.
export function startJob(analysisId, { kind, question = '', agent = '', request = {} }) {
  if (jobs.has(analysisId)) return null;
  const job = { id: crypto.randomUUID(), kind, question: String(question).slice(0, 300), agent, startedAt: Date.now(),
    status: '요청을 보내는 중…', plan: null, questions: null, done: 0, cancelled: false };
  jobs.set(analysisId, job);
  recent.delete(analysisId);
  writeNote(analysisId, job, request);
  return job;
}
// Progress events also update what a returning screen sees; a cancelled job stops at its next event.
export function track(job, event) {
  if (job.cancelled) throw new Cancelled();
  if (event.type === 'status') job.status = event.text;
  if (event.type === 'plan') job.plan = event.plan;
  if (event.type === 'questions') job.questions = event.questions;
  if (event.type === 'run') { job.done += 1; job.plan = null; }
}
export function finishJob(analysisId, job, error) {
  if (jobs.get(analysisId) === job) { jobs.delete(analysisId); removeNote(analysisId); }
  if (error && !job.cancelled) recent.set(analysisId, { message: error, at: Date.now(), question: job.question });
}
export function activeJob(analysisId) {
  const failed = recent.get(analysisId);
  if (failed && Date.now() - failed.at > 10 * 60_000) recent.delete(analysisId);
  return { job: view(jobs.get(analysisId)) ?? null, failed: recent.get(analysisId) ?? null, interrupted: interrupted(analysisId) };
}
export function clearFailure(analysisId) { recent.delete(analysisId); if (!jobs.has(analysisId)) removeNote(analysisId); }
// Analyses with a request cut off by an earlier quit (for the home list).
export function interruptedIds() {
  try { return readdirSync(path.resolve('.data/ai-runs')).filter(id => uuid.test(id) && interrupted(id)); } catch { return []; }
}
export function cancelJob(analysisId) { const job = jobs.get(analysisId); if (job) job.cancelled = true; return Boolean(job); }
export function runningIds() { return [...jobs.keys()]; }
