import { isAllowedLocalRequest } from '../../../../../../../lib/local-api-host.mjs';
import { proposeRevision } from '../../../../../../../lib/analysis-agent.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Streams status, then the cell with its pending proposal.
export async function POST(request, {params}) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, runId} = await params;
  const body = await request.json().catch(()=>null) ?? {};
  const encoder = new TextEncoder();
  const stream = new ReadableStream({async start(controller) {
    const emit = event => { try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch {} };
    try { emit({type:'run', run: await proposeRevision(id, runId, body, emit)}); }
    catch (error) { emit({type:'error', message: error.user ? error.message : '셀을 고치지 못했습니다.'}); }
    finally { try { controller.close(); } catch {} }
  }});
  return new Response(stream, {headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'}});
}
