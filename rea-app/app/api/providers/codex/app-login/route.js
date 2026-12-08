import {createAppCodexLoginHandlers} from '../../../../../lib/codex-app-login.server.mjs';
import {installedAppLoginOwner} from '../../../../../lib/codex-installed-session.server.mjs';
import {isAllowedLocalRequest} from '../../../../../lib/local-api-host.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const login = createAppCodexLoginHandlers(installedAppLoginOwner,'login_required');
function localLogin(request,method) {
  if (!isAllowedLocalRequest(method,request.headers.get('host'),request.headers.get('origin')))
    return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
  return login[method](request);
}
export const GET = request=>localLogin(request,'GET');
export const POST = request=>localLogin(request,'POST');
