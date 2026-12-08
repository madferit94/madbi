import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { bridgeMissing, callBridge } from '../../../../lib/agent-bridge.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Antigravity's model list comes from its CLI; Codex and Claude Code lists ship with the app.
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try {
    const upstream = await callBridge('/models/antigravity');
    if (!upstream) return bridgeMissing();
    return new Response(upstream.body, {status:upstream.status, headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  } catch { return bridgeMissing(); }
}
