import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { notebookSummary } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Compact per-cell facts (title, question, first rows, interpretation, specialist) for the chat panel.
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await notebookSummary((await params).id), {headers:{'Cache-Control':'no-store'}});
}
