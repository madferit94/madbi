import {isAllowedLocalRequest} from '../../../lib/local-api-host.mjs';
import {searchWorkspace} from '../../../lib/workspace-search.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!isAllowedLocalRequest('GET',request.headers.get('host'),request.headers.get('origin'))) return new Response(null,{status:403});
  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (!query || query.length > 200) return Response.json({error:'검색어는 1~200자로 입력해 주세요.'},{status:400});
  try { return Response.json(await searchWorkspace(query),{headers:{'Cache-Control':'no-store'}}); }
  catch { return Response.json({error:'로컬 분석과 위키를 읽지 못했습니다.'},{status:500}); }
}
