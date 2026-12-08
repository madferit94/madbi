import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { activeJob, cancelJob, clearFailure } from '../../../../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const ok = (request, method) => isAllowedLocalRequest(method, request.headers.get('host'), request.headers.get('origin'));
// What is running for this analysis right now (and the last failure, for a screen that was away).
export async function GET(request, {params}) {
  if (!ok(request, 'GET')) return new Response(null, {status:403});
  return Response.json(activeJob((await params).id), {headers:{'Cache-Control':'no-store'}});
}
// Stop the running request (it ends at its next step; nothing half-done is saved) or dismiss the failure note.
export async function DELETE(request, {params}) {
  if (!ok(request, 'DELETE')) return new Response(null, {status:403});
  const {id} = await params;
  clearFailure(id);
  return Response.json({stopping: cancelJob(id)});
}
