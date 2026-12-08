import { randomUUID } from 'node:crypto';
import { isAllowedLocalRequest } from './local-api-host.mjs';

// The installed app-server does not establish the required tool isolation.
const blocked = {
  provider:'codex', mode:'live', status:'blocked', reason:'tool_isolation_unverified',
  sessionId:null, canOpen:false, canSend:false, authStatus:'unverified',
};

const maxBodyBytes = 16 * 1024;
const maxQuestionBytes = 4000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function json(body, status) {
  return Response.json(body, {status, headers:{'Cache-Control':'no-store'}});
}

export async function readBody(request) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json' || !request.body ||
    Number(request.headers.get('content-length')) > maxBodyBytes) return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) break;
      text += decoder.decode(value, {stream:true});
    }
  } catch {
    // Invalid or interrupted input does not reach the policy handler.
  } finally {
    void reader.cancel().catch(() => {});
  }
  return null;
}

function validIntent(body) {
  if (body?.action === 'open' && Object.keys(body).length === 1)
    return true;
  return body?.action === 'send' && Object.keys(body).length === 4 &&
    typeof body.sessionId === 'string' && uuid.test(body.sessionId) &&
    typeof body.requestId === 'string' && uuid.test(body.requestId) &&
    typeof body.question === 'string' && body.question.trim() &&
    new TextEncoder().encode(body.question).length <= maxQuestionBytes;
}

const identity = {provider:'codex',mode:'live'};
const authenticated = {...identity,authStatus:'authenticated'};

// Only trusted server composition may supply a resolver. It resolves the
// current app owner from an authenticated request, never from its JSON body.
export function createCodexChatHandlers(resolveOwner=()=>null, accountConfirmed=()=>false) {
  const sessions = new WeakMap();
  const opening = new WeakSet();
  function blockedState(request) {
    try {
      if (accountConfirmed(request) === true) return {...blocked,authStatus:'authenticated'};
    } catch {}
    return blocked;
  }
  function verifiedOwner(request) {
    try {
      const owner = resolveOwner(request);
      const evidence = owner?.readEvidence();
      if (evidence?.appOwnsSession === true && evidence.officialLoginConfirmed === true &&
          evidence.toolIsolationVerified === true && typeof owner.open === 'function' &&
          typeof owner.send === 'function') return owner;
    } catch {}
    return null;
  }
  function local(request, method) {
    return isAllowedLocalRequest(method,request?.headers.get('host'),request?.headers.get('origin'));
  }
  async function open(request, owner) {
    if (opening.has(owner)) return json({...identity,status:'rejected',reason:'duplicate_or_busy'},409);
    let session = sessions.get(owner);
    if (!session) {
      opening.add(owner);
      try {
        const threadId = await owner.open({signal:request.signal});
        if (request.signal.aborted || verifiedOwner(request) !== owner)
          return json(blockedState(request),423);
        if (typeof threadId !== 'string' || !threadId.trim())
          return json({...identity,status:'unconfirmed'},503);
        session = {id:randomUUID(),threadId,seen:new Set(),busy:false};
        sessions.set(owner,session);
      } catch {
        return json({...identity,status:'unconfirmed'},503);
      } finally {
        opening.delete(owner);
      }
    }
    return json({...authenticated,status:'connected',canSend:true,sessionId:session.id},200);
  }
  async function send(request, owner, {sessionId,requestId,question}) {
    const session = sessions.get(owner);
    if (!session || session.id !== sessionId || session.busy || session.seen.has(requestId))
      return json({...identity,status:'rejected',reason:'session_unavailable_or_busy',requestId},409);
    session.busy = true;
    session.seen.add(requestId);
    let accepted = false;
    try {
      const reply = await owner.send({threadId:session.threadId,requestId,question,signal:request.signal});
      if (request.signal.aborted)
        return json({...identity,status:'unconfirmed',requestId},409);
      if (verifiedOwner(request) !== owner)
        return json({...blockedState(request),requestId},423);
      if (reply?.threadId !== session.threadId || reply.requestId !== requestId ||
          typeof reply.answer !== 'string' || !reply.answer.trim())
        return json({...identity,status:'unconfirmed',requestId},503);
      accepted = true;
      return json({...identity,status:'answered',sessionId,requestId,answer:reply.answer},200);
    } catch {
      return json({...identity,status:'unconfirmed',requestId},503);
    } finally {
      if (accepted) session.busy = false;
      else sessions.delete(owner);
    }
  }
  return {
    GET(request) {
      if (!local(request,'GET')) return json(blocked,200);
      return verifiedOwner(request)
        ? json({...authenticated,status:'ready',canOpen:true,canSend:false},200)
        : json(blockedState(request),200);
    },
    async POST(request) {
      const body = await readBody(request);
      if (!validIntent(body)) return json({...blocked,status:'rejected',reason:'bad_request'},400);
      if (!local(request,'POST')) return json({...identity,status:'rejected',reason:'bad_origin'},403);
      const owner = verifiedOwner(request);
      if (!owner) {
        const state=blockedState(request);
        return json(body.action === 'send' ? {...state,requestId:body.requestId} : state,423);
      }
      if (request.signal.aborted) return json({...identity,status:'unconfirmed'},409);
      return body.action === 'open' ? open(request,owner) : send(request,owner,body);
    },
  };
}

// Production remains blocked until a trusted, isolated official owner exists.
export const {GET:getCodexChat,POST:postCodexChat} = createCodexChatHandlers();
