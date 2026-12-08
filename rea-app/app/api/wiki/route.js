import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
import { listPages, savePage } from '../../../lib/wiki.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const deny = (r, m) => !isAllowedLocalRequest(m, r.headers.get('host'), r.headers.get('origin'));
// List preview: Markdown markers (#, >, -, |, ``` , **, [[ ]]) removed so the line reads as text.
function plain(body) {
  return String(body ?? '').split('\n').filter(l => !/^\s*(```|\|?\s*:?-{3,})/.test(l))
    .map(l => l.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a).replace(/\|/g, ' ').replace(/\*\*|__|`/g, ''))
    .join(' ').replace(/\s+/g, ' ').trim();
}
export async function GET(request) {
  if (deny(request, 'GET')) return new Response(null, {status:403});
  const pages = await listPages();
  return Response.json(pages.map(({body, ...p}) => ({...p, excerpt: plain(body).slice(0, 140)})), {headers:{'Cache-Control':'no-store'}});
}
export async function POST(request) {
  if (deny(request, 'POST')) return new Response(null, {status:403});
  try { return Response.json(await savePage(await request.json())); }
  catch (e) { return Response.json({error: e.user ? e.message : '저장하지 못했습니다.'}, {status: e.user ? 422 : 500}); }
}
