import { randomBytes } from 'node:crypto';
import { createAppLoginRpc } from './codex-app-login-rpc.server.mjs';
import { codexLoginFailure, codexLoginFailureStage } from './codex-login-stage.server.mjs';
import { wasCleanAppLoginLaunchFailure } from './codex-app-login-launcher.server.mjs';

const cookieName = 'rea_app_codex_login';
const chatCookieName = 'rea_app_codex_chat';
const tokenShape = /^[A-Za-z0-9_-]{43}$/;
export const appCodexLoginOwnerKey = Symbol.for('rea.codex.app-login-owner.v1');

export function resolveAppCodexChatOwner(request) {
  return globalThis[appCodexLoginOwnerKey]?.resolveChatOwner(readCodexChatCookie(request)) ?? null;
}

function beforeDeadline(operation, ms, error=Error('deadline')) {
  let timer;
  const expiration = new Promise((_,reject) => {
    timer=setTimeout(()=>reject(error),ms);
  });
  return Promise.race([operation,expiration]).finally(()=>clearTimeout(timer));
}

const publicState = (status, canStart=false, canLogout=false) => ({
  provider:'codex',status,canStart,canLogout,canSend:false,
});

// The app launcher must supply a fresh, exclusively owned transport with app-only
// credentials and callback isolation. No browser request can configure that transport.
export function createAppCodexLoginOwner(openTransport,{
  requestMs=5000, attemptMs=300000, sessionMs=25*60_000, closeMs=3000, requireRelayControl=false,
  rpcFactory=createAppLoginRpc, unauthenticatedStatus='signed_out',
}={}) {
  let current;
  let quarantined=false;

  const available = () => !quarantined && (!current || current.released);
  const owns = token => Boolean(current && token && current.token===token);

  function revokeChat(record) {
    record.chatToken=undefined;
    record.chatAbort.abort();
  }

  // The launcher may supply a separately verified chat transport on the
  // owned login handle. The installed login-only launcher supplies none.
  function chatEvidence(record) {
    if (current !== record || record.status !== 'signed_in' || record.chatAbort.signal.aborted) return null;
    const runtime=record.chatRuntime;
    try {
      if (typeof runtime?.open === 'function' && typeof runtime.send === 'function') {
        const evidence=runtime.readEvidence();
        if (evidence?.appOwnsSession === true && evidence.toolIsolationVerified === true)
          return {appOwnsSession:true,officialLoginConfirmed:true,toolIsolationVerified:true};
      }
    } catch {}
    if (record.chatOwner) record.chatAbort.abort();
    return null;
  }

  function issueChatToken(loginToken) {
    if (!owns(loginToken) || current.status !== 'signed_in') return undefined;
    return current.chatToken ??= randomBytes(32).toString('base64url');
  }

  function chatAccountConfirmed(chatToken) {
    return Boolean(chatToken && chatToken === current?.chatToken && current.status === 'signed_in');
  }

  function resolveChatOwner(chatToken) {
    const record=current;
    if (!chatAccountConfirmed(chatToken) || !chatEvidence(record)) return null;
    function invoke(method,args) {
      const signal=AbortSignal.any([record.chatAbort.signal,args.signal]);
      signal.throwIfAborted();
      if (!chatEvidence(record)) throw Error('chat_owner_unavailable');
      return record.chatRuntime[method]({...args,signal});
    }
    return record.chatOwner ??= {
      readEvidence:()=>chatEvidence(record),
      open:args=>invoke('open',args),
      send:args=>invoke('send',args),
    };
  }

  async function runFixedTrial(chatToken, requestSignal) {
    const record=current;
    if (!chatAccountConfirmed(chatToken) || record.chatAbort.signal.aborted ||
        typeof record.chatRuntime?.runFixedTrial !== 'function') return {status:'blocked'};
    const signal=AbortSignal.any([record.chatAbort.signal,requestSignal]);
    signal.throwIfAborted();
    const result=await record.chatRuntime.runFixedTrial(signal);
    return !signal.aborted && chatAccountConfirmed(chatToken) ? result : {status:'unconfirmed'};
  }

  function failedState(record,state,canStart=false,canLogout=false) {
    const visible=publicState(state,canStart,canLogout);
    return state==='unconfirmed' && record.failureStage ? {...visible,stage:record.failureStage} : visible;
  }
  function release(record,state,error) {
    record.failureStage ??= codexLoginFailureStage(error);
    if (record.closing) return record.closing;
    record.status=state==='signed_out' ? 'starting' : state;
    revokeChat(record);
    clearTimeout(record.timer);
    record.closing=Promise.resolve().then(async()=>{
      try {
        record.abort.abort();
        if (record.rpc) await beforeDeadline(record.rpc.close(),closeMs);
        record.released=!quarantined;
        record.status=state;
      } catch {
        quarantined=true;
        record.status='unconfirmed';
      }
      if (quarantined) record.status='unconfirmed';
      return failedState(record,record.status,available());
    });
    return record.closing;
  }

  function status(token) {
    if (!owns(token)) return publicState(unauthenticatedStatus,available());
    const {status,released}=current;
    return failedState(current,status,Boolean(released && available()),status==='signed_in');
  }

  function verifyAccount(record) {
    return record.accountRead ??= record.rpc.readAccount().finally(()=>{record.accountRead=undefined;});
  }

  async function readStatus(token) {
    const record=current;
    if (owns(token) && record.status === 'signed_in') {
      try { await verifyAccount(record); }
      catch (error) {return release(record,'unconfirmed',error);}
    }
    return status(token);
  }

  async function confirmLogin(record, transport) {
    try {
      clearTimeout(record.timer);
      record.status='starting';
      await beforeDeadline(Promise.resolve(transport.disableAuth?.()),requestMs);
      if (current !== record || record.closing) return;
      await verifyAccount(record);
      if (current !== record || record.closing) return;
      record.status='signed_in';
      record.timer=setTimeout(()=>{void release(record,'signed_out');},sessionMs);
      record.timer.unref?.();
    } catch (error) {
      await release(record,'unconfirmed',error);
    }
  }

  async function start() {
    if (quarantined) return {state:failedState(current,'unconfirmed')};
    if (!available()) return {state:publicState('busy')};
    const record={token:randomBytes(32).toString('base64url'),status:'starting',
      abort:new AbortController(),chatAbort:new AbortController()};
    current=record;
    const handoff=Promise.resolve().then(()=>openTransport(record.abort.signal));
    try {
      let transport;
      try {
        transport=await beforeDeadline(handoff,requestMs,codexLoginFailure('native_connect','timeout'));
      } catch (error) {
        if (wasCleanAppLoginLaunchFailure(error)) return {state:await release(record,'failed')};
        quarantined=true;
        // A transport delivered after acquisition timeout may still own resources.
        void handoff.then(late=>late.close()).catch(()=>{});
        throw error;
      }
      try {
        if (requireRelayControl && (typeof transport.enableAuth !== 'function' ||
            typeof transport.disableAuth !== 'function')) throw Error('login_relay_control_missing');
        record.chatRuntime=transport.chatRuntime;
        record.rpc=rpcFactory(transport,{
          requestMs,
          onLost:error=>{void release(record,'unconfirmed',error);},
          onCompletion:success=>{
            if (record.closing || record.status !== 'awaiting_user') {
              void release(record,'unconfirmed');
            } else if (!success) {
              void release(record,'failed');
            } else {
              void confirmLogin(record,transport);
            }
          },
        });
      } catch {
        record.rpc={close:()=>Promise.resolve().then(()=>transport.close())};
        throw Error('transport_unconfirmed');
      }
      const authUrl=await record.rpc.start();
      if (record.closing) return {state:await record.closing};
      await beforeDeadline(Promise.resolve(transport.enableAuth?.()),requestMs);
      if (current !== record || record.closing) return {state:await record.closing};
      record.status='awaiting_user';
      record.timer=setTimeout(()=>{void release(record,'failed');},attemptMs);
      return {state:{...status(record.token),authUrl},token:record.token};
    } catch (error) {
      const state=await release(record,'unconfirmed',error);
      return {state:failedState(record,state.status,state.canStart,state.canLogout)};
    }
  }

  async function logout(token) {
    if (!owns(token) || current.status !== 'signed_in' || current.closing) return {state:publicState('busy')};
    const record=current;
    record.status='starting';
    revokeChat(record);
    try {
      if (record.accountRead) await record.accountRead;
      if (record.closing) return {state:await record.closing};
      await record.rpc.logout();
      const state=await release(record,'signed_out');
      return {state,clear:state.status==='signed_out'};
    } catch (error) {
      const state=await release(record,'unconfirmed',error);
      return {state:failedState(record,state.status,state.canStart,state.canLogout)};
    }
  }
  return {status,readStatus,start,logout,issueChatToken,chatAccountConfirmed,resolveChatOwner,runFixedTrial};
}

function readCookie(request, name=cookieName) {
  const matches=(request.headers.get('cookie') ?? '').split(';').map(x=>x.trim())
    .filter(x=>x.startsWith(name+'='));
  const value=matches[0]?.slice(name.length+1);
  return matches.length===1 && tokenShape.test(value) ? value : undefined;
}

export const readCodexChatCookie = request=>readCookie(request,chatCookieName);

function respond(state,status=200,token,maxAge=1800) {
  const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
  if (token !== undefined)
    headers['Set-Cookie']=cookieName+'='+token+'; Path=/api/providers/codex/app-login; HttpOnly; SameSite=Strict; Max-Age='+maxAge;
  return Response.json(state,{status,headers});
}

async function actionOf(request) {
  const type=request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type!=='application/json' || !request.body || Number(request.headers.get('content-length'))>128) return null;
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0, text='';
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>128) return null;
      text+=decoder.decode(value,{stream:true});
    }
    return /^[ \t\r\n]*\{[ \t\r\n]*"action"[ \t\r\n]*:[ \t\r\n]*"(start|logout)"[ \t\r\n]*\}[ \t\r\n]*$/
      .exec(text+decoder.decode())?.[1] ?? null;
  } catch {
    // Invalid inputs cannot reach the runtime.
  } finally {
    void reader.cancel().catch(()=>{});
  }
  return null;
}

export function createAppCodexLoginHandlers(getOwner=()=>null, inactiveStatus='unavailable') {
  return {
    async GET(request) {
      const owner=getOwner();
      const token=readCookie(request);
      const response=respond(owner ? await owner.readStatus(token) : publicState(inactiveStatus));
      const chatToken=owner?.issueChatToken(token);
      if (chatToken) response.headers.append('Set-Cookie',
        chatCookieName+'='+chatToken+'; Path=/api/providers/codex/chat; HttpOnly; SameSite=Strict; Max-Age=1500');
      return response;
    },
    async POST(request) {
      const action=await actionOf(request);
      if (!action) return respond({...publicState('failed'),reason:'bad_request'},400);
      const owner=getOwner();
      if (!owner) return respond(publicState(inactiveStatus),423);
      const {state,token,clear}=action==='start' ? await owner.start() : await owner.logout(readCookie(request));
      const code=state.status==='busy' ? 409 : ['awaiting_user','signed_out'].includes(state.status) ? 200 : 503;
      return respond(state,code,clear?'':token,clear?0:1800);
    },
  };
}
