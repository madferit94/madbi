import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { approvePage, deletePage, readPage, savePage } from '../../../../lib/wiki.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const deny = (r, m) => !isAllowedLocalRequest(m, r.headers.get('host'), r.headers.get('origin'));
export async function GET(request, {params}) {
  if (deny(request, 'GET')) return new Response(null, {status:403});
  const page = await readPage(decodeURIComponent((await params).slug));
  return page ? Response.json(page) : Response.json({error:'페이지가 없습니다.'}, {status:404});
}
export async function PUT(request, {params}) {
  if (deny(request, 'PUT')) return new Response(null, {status:403});
  const slug = decodeURIComponent((await params).slug);
  try { const body = await request.json(); if (body.action === 'approve') return Response.json(await approvePage(slug,body)); return Response.json(await savePage({...body, slug: body.slug ?? slug}, slug)); }
  catch (e) { return Response.json({error: e.user ? e.message : '저장하지 못했습니다.'}, {status: e.user ? 422 : 500}); }
}
export async function DELETE(request, {params}) {
  if (deny(request, 'DELETE')) return new Response(null, {status:403});
  return Response.json({ok: await deletePage(decodeURIComponent((await params).slug))});
}
