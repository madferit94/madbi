import {randomUUID} from 'node:crypto';
import {createAntigravityAppSession} from './antigravity-acp-session.server.mjs';
import {isAllowedLocalRequest} from './local-api-host.mjs';

const registryKey = Symbol.for('madbi.antigravity.chat.owners.v1');
const owners = globalThis[registryKey] ??= new Map();
const cookieName = 'madbi_ag_owner';
const uuid = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

// Only an app-owned login controller can provision a profile and deliver this
// cookie to its browser. The HTTP interface cannot provision or approve one.
export async function prepareAntigravityChatOwner(stateParent, launchAuthenticated, readChecks) {
  if (typeof readChecks !== 'function') throw Error('owner_checks_missing');
  const session = await createAntigravityAppSession(stateParent,launchAuthenticated);
  const token = randomUUID();
  const owner = {session,readChecks};
  owners.set(token,owner);
  return {
    profile:session.profile,
    cookie:cookieName+'='+token+'; HttpOnly; SameSite=Strict; Path=/api/providers/antigravity',
    async close() {
      owners.delete(token);
      await session.close();
    },
  };
}

function verifiedOwner(request) {
  const cookies = (request.headers.get('cookie') ?? '').split(';').map(v=>v.trim())
    .filter(v=>v.startsWith(cookieName+'='));
  if (cookies.length !== 1) return null;
  const owner = owners.get(cookies[0].slice(cookieName.length+1));
  if (!owner) return null;
  try {
    const evidence = owner.readChecks(owner.session.profile);
    return evidence?.launcherVerified === true && evidence.officialLoginVerified === true &&
      evidence.permissionsVerified === true ? owner : null;
  } catch { return null; }
}

const base = {provider:'antigravity',providerId:'antigravity',mode:'live',canLogin:false};
const blocked = {status:'blocked',reasonCode:'app_session_isolation_unverified',
  reason:'앱 전용 실행기·공식 로그인·권한 격리 조건을 모두 확인할 수 없습니다.',
  authStatus:'unverified',sessionId:null,canOpen:false,canSend:false};
function json(fields,status=200) {
  return Response.json({...base,...fields},{status,headers:{'Cache-Control':'no-store'}});
}
export function antigravityStatus(request) {
  return json(verifiedOwner(request) ? {status:'ready',authStatus:'authenticated',canOpen:true,canSend:false} : blocked);
}

async function readIntent(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) { void reader.cancel().catch(()=>{}); return null; }
      chunks.push(value);
    }
    const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if (data?.action === 'open' && Object.keys(data).length === 1) return data;
    if (data?.action === 'send' && Object.keys(data).length === 4 && uuid(data.sessionId) &&
        uuid(data.requestId) && typeof data.question === 'string' && data.question.trim() &&
        Buffer.byteLength(data.question)<=4000) return data;
  } catch { return null; }
  finally { reader.releaseLock(); }
  return null;
}

export async function antigravityIntent(request) {
  if (!isAllowedLocalRequest('POST',request.headers.get('host'),request.headers.get('origin')))
    return json({status:'rejected',reason:'bad_origin'},403);
  const data = await readIntent(request);
  if (!data) return json({status:'rejected',reason:'bad_request'},400);
  const owner = verifiedOwner(request);
  if (!owner) return json({...blocked,...(data.action==='send' ? {requestId:data.requestId} : {})},423);
  try {
    if (data.action === 'open') {
      const sessionId = await owner.session.open();
      if (verifiedOwner(request) !== owner) return json(blocked,423);
      return json({status:'connected',authStatus:'authenticated',canSend:true,sessionId});
    }
    const reply = await owner.session.send(data.sessionId,data.requestId,data.question);
    if (verifiedOwner(request) !== owner) return json({status:'unconfirmed'},409);
    return json({status:'answered',...reply});
  } catch (err) {
    if (['session_unavailable','duplicate_or_busy'].includes(err?.message))
      return json({status:'rejected',reason:err.message},409);
    return json({status:'unconfirmed'},503);
  }
}
