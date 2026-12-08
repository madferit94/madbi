import { NextResponse } from 'next/server';
import { isAllowedLocalRequest } from './lib/local-api-host.mjs';

// The Origin/Host check stops other web pages; the per-launch cookie set by
// the Mac app's own web view (MADBI_UI_TOKEN) also stops other local programs,
// which could otherwise fake the Origin header.
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function proxy(request) {
  const deny = () => new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  if (!isAllowedLocalRequest(request.method, request.headers.get('host'), request.headers.get('origin'))) return deny();
  const token = process.env.MADBI_UI_TOKEN;
  if (token && !sameText(request.cookies.get('madbi_ui')?.value, token)) return deny();
  return NextResponse.next();
}

export const config = { matcher: ['/api/:path*', '/analysis/:id', '/analysis/:id/preview'] };
