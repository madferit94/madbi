import { snapshotUnsentRequest } from './time-series-response.mjs';

// readCurrent returns the stored request and the current source for its analysis
// from one consistent read. A historical version on the request alone is insufficient.
export async function matchesCurrentUnsentRequest(expected, readCurrent) {
  const prior = snapshotUnsentRequest(expected);
  if (!prior || typeof readCurrent !== 'function') return false;

  try {
    const current = await readCurrent({ analysis_id: prior.analysis_id, id: prior.id });
    const row = snapshotUnsentRequest(current?.row);
    return Boolean(row && row.id === prior.id && row.analysis_id === prior.analysis_id &&
      row.source_id === prior.source_id && row.input_version === prior.input_version &&
      current.source?.id === row.source_id && current.source.input_version === row.input_version);
  } catch {
    return false;
  }
}
