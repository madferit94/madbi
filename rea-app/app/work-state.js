'use client';

// Shared by the analysis screen: what ⌘Z takes back, the short message at the bottom,
// and whether the notebook changed since it was last saved (⌘S makes a version).
const stack = [];
export const work = {analysisId:null, dirty:false, save:null};
export function toast(text) { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('madbi:toast',{detail:{text:String(text)}})); }
export function pushUndo(label, run, tag = null) { stack.push({label, run, tag}); if (stack.length > 50) stack.shift(); }
// An entry undone another way (e.g. the ‘되돌리기’ bar after a deletion) leaves the stack.
export function dropUndo(tag) { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) stack.splice(i, 1); }
export function clearUndo() { stack.length = 0; }
let running = false;
export async function undoLast() {
  if (running) return;
  const step = stack.pop();
  if (!step) { toast('되돌릴 작업이 없습니다'); return; }
  running = true;
  try { await step.run(); toast('되돌림 · ' + step.label); }
  catch (e) { toast('되돌리지 못했습니다 · ' + step.label); }
  finally { running = false; }
}
// A short fingerprint of the notebook's cells (order, names, memo text, code, answers, charts, table tools, recalculation).
export function signature(runs) {
  const text = JSON.stringify(runs.map(r=>[r.id, r.title, r.text ?? null, r.updatedAt ?? 0, r.editedAt ?? 0, r.history?.length ?? 0, r.steps?.map(s=>s.code) ?? null, r.chart ?? null, r.tableView ?? null, r.recomputedAt ?? 0, r.chartEditedAt ?? 0, r.answer ?? '', r.specialistResult?.charts?.map(c=>c.chart?.colors ?? null) ?? null]));
  let h = 5381; for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return runs.length + ':' + (h >>> 0).toString(36);
}
const key = id => 'madbi-saved-' + id;
export function savedSignature(id) { try { return window.localStorage.getItem(key(id)); } catch { return null; } }
export function rememberSaved(id, sig) { try { if (sig === null) window.localStorage.removeItem(key(id)); else window.localStorage.setItem(key(id), sig); } catch {} }
