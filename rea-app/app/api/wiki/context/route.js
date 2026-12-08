import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { contextFor } from '../../../../lib/wiki.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Wiki pages relevant to a question, for the chat panel to attach.
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const q = new URL(request.url).searchParams.get('q') ?? '';
  return Response.json(await contextFor(q.slice(0, 2000), {limit: 5000}), {headers:{'Cache-Control':'no-store'}});
}
