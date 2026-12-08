import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { addItem, readEvals, removeItem, runSuite } from '../../../../../lib/analysis-evals.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const allowed = request => isAllowedLocalRequest(request.method, request.headers.get('host'), request.headers.get('origin'));
// GET → {items, runs}. POST {action:'add', runId, question} | {action:'remove', itemId} → {items, runs}.
// POST {action:'run', agent, model, effort} streams NDJSON: status / item events, then {type:'run', run}.
export async function GET(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  return Response.json(await readEvals((await params).id), {headers:{'Cache-Control':'no-store'}});
}
export async function POST(request, {params}) {
  if (!allowed(request)) return new Response(null, {status:403});
  const id = (await params).id;
  const body = await request.json().catch(()=>null) ?? {};
  if (body.action === 'run') {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({async start(controller) {
      const emit = event => { try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch {} };
      try { emit({type:'run', run: await runSuite(id, body, emit)}); }
      catch (error) { emit({type:'error', message: error.user ? error.message : '평가를 실행하지 못했습니다.'}); }
      finally { try { controller.close(); } catch {} }
    }});
    return new Response(stream, {headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'}});
  }
  try {
    if (body.action === 'add') return Response.json(await addItem(id, body));
    if (body.action === 'remove') return Response.json(await removeItem(id, body.itemId));
    return Response.json({error:'요청을 확인해 주세요.'}, {status:400});
  } catch (error) { return Response.json({error: error.user ? error.message : '평가 항목을 저장하지 못했습니다.'}, {status: error.user ? 422 : 500}); }
}
