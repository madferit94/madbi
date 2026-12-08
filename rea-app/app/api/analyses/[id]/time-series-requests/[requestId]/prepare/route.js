import { existingConnection } from '../../../../../../../lib/analyses.js';
import { createCurrentRequestReader } from '../../../../../../../lib/read-current-unsent-request.server.mjs';
import { snapshotUnsentRequest } from '../../../../../../../lib/time-series-response.mjs';

import { localEngineWindow } from '../../../../../../../lib/local-engine-window.server.mjs';

function verdict(status, version = null, forecastEvidence = null) {
  return Response.json(forecastEvidence ? { status, version, resultId:forecastEvidence.result.result_id, forecastEvidence } : { status, version }, { headers: { 'Cache-Control': 'no-store' } });
}

// POST keeps the existing exact-origin guard on this explicit local action.
// The handler performs only reads and never initializes or migrates storage.
export async function POST(_request, { params }) {
  const { id, requestId } = await params;
  try {
    const db = await existingConnection();
    const current = await createCurrentRequestReader(db)({ analysis_id: id, id: requestId });
    const row = snapshotUnsentRequest(current?.row);
    const version = current?.source?.input_version;
    if (!row || !version) return verdict('unavailable');
    return version === row.input_version ? verdict('ready', version, localEngineWindow.read(row)) : verdict('changed', version);
  } catch {
    return verdict('unavailable');
  }
}
