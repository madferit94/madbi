import { matchSpecialistInput, snapshotUnsentRequest } from './time-series-response.mjs';

const LOOKUP_TIMEOUT_MS = 5_000;

export async function readSpecialistRecord(lookup, key) {
  let timer;
  try {
    const deadline = new Promise(resolve => {
      timer = setTimeout(resolve, LOOKUP_TIMEOUT_MS, null);
    });
    return await Promise.race([lookup(key), deadline]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function readMatchedDispatch(request, readDispatch) {
  if (typeof readDispatch !== 'function') return null;
  const snapshot = snapshotUnsentRequest(request);
  if (!snapshot) return null;

  const key = {
    request_id: snapshot.id,
    analysis_id: snapshot.analysis_id,
    source_id: snapshot.source_id,
    input_version: snapshot.input_version,
  };
  const record = await readSpecialistRecord(readDispatch, key);
  if (!record) return null;
  try {
    const dispatch = Object.freeze({ ...record });
    const identity = matchSpecialistInput(snapshot, dispatch);
    return identity ? { dispatch, identity } : null;
  } catch {
    return null;
  }
}

// Preserve the identity-only contract for existing callers.
export async function readSpecialistInput(request, readDispatch) {
  const matched = await readMatchedDispatch(request, readDispatch);
  return matched?.identity ?? null;
}
