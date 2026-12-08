import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { deleteConversation, readConversation, saveConversation } from '../../../../../lib/agent-conversations.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const deny = (request, method) => !isAllowedLocalRequest(method, request.headers.get('host'), request.headers.get('origin'));
const reply = (body, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}});
export async function GET(request, {params}) {
  if (deny(request, 'GET')) return new Response(null, {status:403});
  const found = await readConversation((await params).id);
  return found ? reply(found) : reply({error:'대화를 찾을 수 없습니다.'}, 404);
}
export async function PUT(request, {params}) {
  if (deny(request, 'PUT')) return new Response(null, {status:403});
  const text = await request.text();
  if (text.length > 2_500_000) return reply({error:'대화가 너무 깁니다.'}, 413);
  let body; try { body = JSON.parse(text); } catch { return reply({error:'형식 오류'}, 400); }
  const saved = await saveConversation((await params).id, body);
  return saved ? reply({ok:true}) : reply({error:'대화 형식을 확인해 주세요.'}, 400);
}
export async function DELETE(request, {params}) {
  if (deny(request, 'DELETE')) return new Response(null, {status:403});
  return (await deleteConversation((await params).id)) ? reply({ok:true}) : reply({error:'형식 오류'}, 400);
}
