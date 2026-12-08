import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { tutorHistory, tutorTurn } from '../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, {params}) {
  try { return Response.json(await tutorHistory((await params).id)); }
  catch { return Response.json({error:'학습 기록을 읽지 못했습니다.'}, {status:400}); }
}

export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin')))
    return new Response(null, {status:403});
  try { return Response.json(await tutorTurn((await params).id, await request.json())); }
  catch (error) { return Response.json({error:error.message}, {status:400}); }
}
