import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { bridgeMissing, callBridge } from '../../../../lib/agent-bridge.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin')))
    return new Response(null, {status:403});
  const body = await request.text();
  if (body.length > 400000) return Response.json({error:'질문이 너무 깁니다.'}, {status:413});
  try {
    const upstream = await callBridge('/auth-code', {method:'POST', body, headers:{'Content-Type':'application/json'}, signal:request.signal});
    if (!upstream) return bridgeMissing();
    return new Response(upstream.body, {status:upstream.status,
      headers:{'Content-Type':upstream.headers.get('Content-Type') ?? 'application/json','Cache-Control':'no-store'}});
  } catch { return bridgeMissing(); }
}
