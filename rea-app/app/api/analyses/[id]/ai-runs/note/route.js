import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { saveNote } from '../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const run = await saveNote((await params).id, await request.json().catch(()=>({})) ?? {});
  return run ? Response.json(run) : Response.json({error:'메모를 저장하지 못했습니다.'}, {status:400});
}
