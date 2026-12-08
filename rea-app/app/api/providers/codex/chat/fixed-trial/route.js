import { installedAppLoginOwner } from '../../../../../../lib/codex-installed-session.server.mjs';
import { readCodexChatCookie } from '../../../../../../lib/codex-app-login.server.mjs';
import { readBody } from '../../../../../../lib/codex-chat-gate.mjs';
import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { trialVersion } from '../../../../../../lib/codex-fixed-trial.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

function json(body,status) {
  return Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
}
export async function POST(request) {
  if (!isAllowedLocalRequest('POST',request.headers.get('host'),request.headers.get('origin')))
    return json({status:'blocked'},403);
  const input=await readBody(request);
  if (!input || Object.keys(input).length!==2 || input.version!==trialVersion || input.consent!==true)
    return json({status:'consent_required'},400);
  if (request.signal.aborted) return json({status:'unconfirmed'},409);
  try {
    const owner=installedAppLoginOwner();
    const output=await owner?.runFixedTrial(readCodexChatCookie(request),request.signal);
    if (output?.status==='completed') return json(output,200);
    return output?.status==='unconfirmed' ? json({status:'unconfirmed'},503) : json({status:'blocked'},423);
  } catch {
    return json({status:'unconfirmed'},503);
  }
}
