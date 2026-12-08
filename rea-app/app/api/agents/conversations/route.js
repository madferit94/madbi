import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { listConversations } from '../../../../lib/agent-conversations.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  return Response.json(await listConversations(), {headers:{'Cache-Control':'no-store'}});
}
