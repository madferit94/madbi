import {mkdir, mkdtemp, realpath, rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {isAbsolute, join, resolve, sep} from 'node:path';
import {createAppCodexLoginOwner, readCodexChatCookie} from './codex-app-login.server.mjs';
import {trialQuestions} from './codex-fixed-trial.mjs';
import {officialCodexAuthUrl} from './codex-app-login-rpc.server.mjs';
import {nativeCodexLaunchConfiguration} from './codex-native-transport.server.mjs';
import {codexLoginFailure, codexLoginFailureStage, isLoginCleanupUnconfirmed} from './codex-login-stage.server.mjs';

const NO_APPROVAL = 'never';
const READ_ONLY = {type:'readOnly',networkAccess:false};
const OFFICIAL_PROVIDER = 'openai';
const OFFICIAL_CHATGPT_BASE = 'https://chatgpt.com/backend-api/';
const disabledFeatures = ['shell_tool','hooks','apps','plugins','multi_agent','skill_mcp_dependency_install'];
const MAX_FRAME = 256 * 1024;
const MAX_TEXT = 32 * 1024;
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const identifier = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const loginUuid = /^[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}$/;
const metadata = new Set(['configWarning','warning','deprecationNotice','remoteControl/status/changed',
  'account/updated','account/rateLimits/updated']);
export const installedCodexOwnerKey = Symbol.for('rea.codex.installed-owner.v1');

export function installedAppLoginOwner() {
  if (globalThis[installedCodexOwnerKey]) return globalThis[installedCodexOwnerKey];
  const native = nativeCodexLaunchConfiguration();
  if (!native) return null;
  // Native can prepare official login under a file sandbox. Its socket does
  // not establish the separate permissions needed for model/tool activity.
  return globalThis[installedCodexOwnerKey] = createAppScopedCodexLoginOwner({
    ...native,allowFixedTrial:true,protection:{personalCodexFilesBlocked:true,officialLoginTransportVerified:true},
  });
}

export function resolveInstalledCodexOwner(request) {
  return installedAppLoginOwner()?.resolveChatOwner(readCodexChatCookie(request)) ?? null;
}

export function installedCodexAccountConfirmed(request) {
  return installedAppLoginOwner()?.chatAccountConfirmed(readCodexChatCookie(request)) === true;
}

export function installedCodexLaunchSpec(executable, root) {
  if (typeof executable !== 'string' || !isAbsolute(executable) || resolve(executable) !== executable ||
      !executable.endsWith('/.local/bin/codex') || !isAbsolute(root) || root === '/')
    throw Error('invalid_local_session');
  const userInstallHome = executable.slice(0,-'/.local/bin/codex'.length);
  if (!userInstallHome || root === userInstallHome || root.startsWith(join(userInstallHome,'.codex')+sep) ||
      root === join(userInstallHome,'.codex')) throw Error('invalid_local_session');
  const home = join(root,'home');
  return {
    executable,
    args:['app-server','--listen','stdio://','-c','cli_auth_credentials_store="ephemeral"',
      '-c','sandbox_mode="read-only"','-c','approval_policy="never"','-c','web_search="disabled"',
      '-c','model_provider="'+OFFICIAL_PROVIDER+'"','-c','chatgpt_base_url="'+OFFICIAL_CHATGPT_BASE+'"',
      ...disabledFeatures.flatMap(feature=>['-c','features.'+feature+'=false'])],
    cwd:join(root,'work'),
    env:{HOME:home,CFFIXED_USER_HOME:home,CODEX_HOME:join(home,'.codex'),TMPDIR:join(root,'tmp'),
      PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin'},
    shell:false,
  };
}

export function matchesInstalledChatConfiguration(result) {
  const config=result?.config;
  return object(config) && config.sandbox_mode==='read-only' && config.approval_policy===NO_APPROVAL &&
    config.model_provider===OFFICIAL_PROVIDER && config.chatgpt_base_url===OFFICIAL_CHATGPT_BASE &&
    config.web_search==='disabled' && object(config.features) &&
    disabledFeatures.every(feature=>config.features[feature]===false) &&
    object(config.mcp_servers) &&
    Object.values(config.mcp_servers).every(server=>object(server) && server.enabled===false);
}

// Native launcher stages only the verified vendor executable, not the npm
// shim's home tree. No auth file, config, or socket from the install root is
// mounted. This profile establishes a file boundary, not network isolation.
export function appScopedCodexFileProfile(root, stagedBinary) {
  if (!isAbsolute(root) || root === '/' || resolve(root) !== root ||
      stagedBinary !== join(root,'runner')) throw Error('invalid_app_file_policy');
  return `(version 1)
(allow default)
(deny file-read-data)
(allow file-read-data (literal "/") (subpath "/System") (subpath "/usr/lib") (subpath ${JSON.stringify(root)}))
(deny file-write*)
(allow file-write* (subpath ${JSON.stringify(root)}))
(deny process-fork)
(deny process-exec)
(allow process-exec (literal ${JSON.stringify(stagedBinary)}))`;
}

const loginSteps = {initialize:'initialize','account/read':'account_read','account/login/start':'login_start'};
function prepareWire({input,output}, deadlineMs, release, accountMode) {
  let partial = Buffer.alloc(0), pending, gone = false, id = 0, step = 'initialize';
  let onNotice = () => { throw Error('unexpected_notification'); };
  let onClose = () => {};
  const decoder = new TextDecoder('utf-8',{fatal:true});

  function fail(cause='closed', observedError) {
    if (gone) return;
    gone = true;
    const error=codexLoginFailureStage(observedError) ? observedError : codexLoginFailure(step,cause);
    pending?.finish(false,error);
    onClose();
    void release(error).catch(() => {});
  }

  function receive(chunk) {
    if (gone) return;
    try {
      const bytes = Buffer.from(chunk);
      let offset = 0;
      while (!gone && offset < bytes.length) {
        const newline = bytes.indexOf(10,offset);
        const part = bytes.subarray(offset,newline < 0 ? bytes.length : newline);
        if (partial.length + part.length > MAX_FRAME) return fail('protocol_error');
        partial = Buffer.concat([partial,part]);
        if (newline < 0) return;
        offset = newline + 1;
        const frame = JSON.parse(decoder.decode(partial));
        partial = Buffer.alloc(0);
        if (!object(frame)) return fail('protocol_error');
        if (Object.hasOwn(frame,'id')) {
          if (Object.hasOwn(frame,'method') || pending?.id !== frame.id ||
              Object.hasOwn(frame,'error') || !object(frame.result))
            return fail(Object.hasOwn(frame,'error')?'rejected':'protocol_error');
          pending.finish(true,frame.result);
        } else {
          if (!object(frame.params)) return fail('protocol_error');
          if (frame.method === 'account/updated' && !accountMode(frame.params.authMode)) return fail('mismatch');
          if (!metadata.has(frame.method)) {
            try { onNotice(frame.method,frame.params); } catch { return fail('unexpected_notice'); }
          }
        }
      }
    } catch { fail('protocol_error'); }
  }

  input.on('data', receive);
  const disconnected=()=>fail();
  input.once('end', disconnected);
  input.once('close', disconnected);
  input.on('error', error=>fail('closed',error));
  output.once('close', disconnected);
  output.on('error', disconnected);

  function write(frame) {
    if (gone) throw Error('installed_session_closed');
    output.write(JSON.stringify(frame)+'\n',error => { if (error) fail(); });
  }

  return {
    get available() { return !gone; },
    setNotice(handler, closed = () => {}) { onNotice = handler; onClose = closed; },
    initialized() { write({method:'initialized'}); },
    call(method, params, signal) {
      signal.throwIfAborted();
      if (gone || pending) throw Error('installed_session_unavailable');
      step = loginSteps[method] ?? step;
      return new Promise((resolve,reject) => {
        const timer = setTimeout(()=>fail('timeout'),deadlineMs);
        pending = {id:++id,finish(success,result) {
          pending = undefined;
          clearTimeout(timer);
          signal.removeEventListener('abort',disconnected);
          if (success) resolve(result);
          else reject(result);
        }};
        signal.addEventListener('abort',disconnected,{once:true});
        if (signal.aborted) return fail();
        try { write({id,method,params}); } catch { fail(); }
      });
    },
    close() {
      fail();
    },
  };
}

function waitForTurn(wire, threadId, deadlineMs, signal) {
  let turnId, finalAnswer, legacyAnswer, terminal = false;
  const completedItems = new Set();
  const result = Promise.withResolvers();
  // On close the caller also awaits its RPC. Avoid a detached rejection.
  void result.promise.catch(() => {});
  const timer = setTimeout(aborted,deadlineMs);
  function aborted() {
    result.reject(Error('installed_turn_unconfirmed'));
    wire.close();
  }
  signal.addEventListener('abort',aborted,{once:true});
  if (signal.aborted) aborted();

  function bind(id) {
    if (!identifier(id) || (turnId && turnId !== id)) throw Error('installed_turn_mismatch');
    return turnId ??= id;
  }
  wire.setNotice((method, data) => {
    if (terminal || data.threadId !== threadId) throw Error('installed_thread_mismatch');
    if (method === 'turn/started' || method === 'turn/completed') {
      bind(data.turn?.id);
      if (method === 'turn/completed') {
        terminal = true;
        if (data.turn.status !== 'completed' || (!finalAnswer && !legacyAnswer)) {
          aborted();
          return;
        }
        result.resolve({turnId,answer:finalAnswer ?? legacyAnswer});
      }
      return;
    }
    bind(data.turnId);
    if (method === 'item/agentMessage/delta') return;
    if (method !== 'item/started' && method !== 'item/completed')
      throw Error('installed_notification_unsupported');
    const item = data.item;
    if (!object(item) || !identifier(item.id) || !['userMessage','agentMessage','reasoning'].includes(item.type))
      throw Error('installed_tool_event_rejected');
    if (method !== 'item/completed' || item.type !== 'agentMessage') return;
    if (completedItems.has(item.id) || completedItems.size >= 32 ||
        typeof item.text !== 'string' || Buffer.byteLength(item.text) > MAX_TEXT)
      throw Error('installed_answer_invalid');
    completedItems.add(item.id);
    if (item.phase === 'final_answer') {
      if (finalAnswer || !item.text.trim()) throw Error('installed_final_invalid');
      finalAnswer = item.text;
    } else if (item.phase == null) legacyAnswer = item.text.trim() ? item.text : undefined;
    else if (item.phase === 'partial_answer') legacyAnswer = undefined;
    else if (item.phase !== 'commentary') throw Error('installed_phase_unknown');
  }, aborted);

  return {result:result.promise,bind,close() {
    clearTimeout(timer);
    signal.removeEventListener('abort',aborted);
  }};
}

// The native bootstrap owns the executable, work root, and verified process
// boundary. This module never reads the personal Codex home or credentials.
export function createAppScopedCodexLoginOwner({executable,workRoot,launch,protection,
  deadlineMs=15000,allowFixedTrial=false}) {
  if (typeof launch !== 'function' || protection?.personalCodexFilesBlocked !== true ||
      protection?.officialLoginTransportVerified !== true)
    return null;
  const chatIsolationVerified = protection.unexpectedNetworkBlocked === true &&
    protection.toolExecutionBlocked === true;
  return createAppCodexLoginOwner(signal=>prepareAppScopedTransport({
    executable,workRoot,launch,signal,deadlineMs,chatIsolationVerified,allowFixedTrial,
  }),{rpcFactory:(transport,callbacks)=>transport.bindLoginCallbacks(callbacks),
    unauthenticatedStatus:'login_required'});
}

async function prepareAppScopedTransport({executable,workRoot,launch,signal,deadlineMs,chatIsolationVerified,allowFixedTrial}) {
  signal.throwIfAborted();
  let root;
  try { root = await mkdtemp(join(await realpath(workRoot),'madbi-codex-')); }
  catch { throw codexLoginFailure('native_scope','rejected'); }
  let transport, wire, closed, signedIn=false, callbackSeen=false, thread, turns=0, busy=false;
  let chatConfigRejected=false, trialStarted=false;
  let notifyLoss=()=>{}, notifyCompletion=()=>{};
  const release = () => closed ??= (async () => {
    signal.removeEventListener('abort',abort);
    signedIn = false;
    await transport?.close();
    await rm(root,{recursive:true,force:true});
  })();
  const abort = () => { wire?.close(); void release().catch(() => {}); };
  let spec;
  try {
    spec = installedCodexLaunchSpec(executable,root);
    for (const dir of [spec.env.HOME,spec.env.CODEX_HOME,spec.env.TMPDIR,spec.cwd])
      await mkdir(dir,{mode:0o700});
  } catch {
    await release();
    throw codexLoginFailure('native_scope','rejected');
  }
  try {
    transport = await launch(spec,signal);
    signal.addEventListener('abort',abort,{once:true});
    signal.throwIfAborted();
    wire = prepareWire(transport,deadlineMs,error => {
      notifyLoss(error);
      return release();
    },mode => signedIn ? mode === 'chatgpt' : mode === 'chatgpt' || mode === null);
  } catch (error) {
    wire?.close();
    if (!isLoginCleanupUnconfirmed(error)) await release();
    throw codexLoginFailureStage(error) ? error : codexLoginFailure('native_connect','rejected');
  }
  const cwd = spec.cwd;
  async function checkChatConfig(callSignal) {
    const config = await wire.call('config/read',{cwd,includeLayers:false},callSignal);
    if (matchesInstalledChatConfiguration(config)) return true;
    chatConfigRejected=true;
    return false;
  }
  const chatRuntime = {
    readEvidence() {
      return chatIsolationVerified && !chatConfigRejected && !closed && signedIn && wire.available
        ? {appOwnsSession:true,toolIsolationVerified:true} : null;
    },
    open:args=>openThread(args.signal,false),
    send:args=>sendTurn(args,false),
    async runFixedTrial(callSignal) {
      if (!allowFixedTrial || chatIsolationVerified || trialStarted || !signedIn || closed || !wire.available)
        return {status:'blocked'};
      trialStarted=true;
      const threadId=await openThread(callSignal,true);
      if (!threadId) return {status:'blocked'};
      const answers=[];
      for (const question of trialQuestions) {
        const reply=await sendTurn({threadId,requestId:randomUUID(),question,signal:callSignal},true);
        if (!reply) return {status:'blocked'};
        answers.push(reply.answer);
      }
      return {status:'completed',answers};
    },
  };
  async function openThread(callSignal, trial) {
    if ((!chatIsolationVerified && !trial) || chatConfigRejected || closed || !signedIn || busy || thread)
      throw Error('installed_open_unavailable');
    let announced;
    wire.setNotice((method,params) => {
      if (method !== 'thread/started' || announced || !identifier(params.thread?.id) ||
          params.thread?.ephemeral !== true) throw Error('installed_thread_notice_rejected');
      announced = params.thread.id;
    });
    busy = true;
    try {
      if (!await checkChatConfig(callSignal)) return null;
      const receipt = await wire.call('thread/start',{
        cwd, ephemeral:true, approvalPolicy:NO_APPROVAL, sandbox:'read-only', environments:[],
      },callSignal);
      const t = receipt.thread;
      if (!identifier(t?.id) || t.ephemeral !== true || t.cwd !== cwd || receipt.cwd !== cwd ||
          (announced && announced !== t.id) || !Array.isArray(t.turns) || t.turns.length ||
          receipt.modelProvider !== OFFICIAL_PROVIDER || receipt.approvalPolicy !== NO_APPROVAL ||
          receipt.sandbox?.type !== READ_ONLY.type ||
          receipt.sandbox.networkAccess !== false ||
          (receipt.instructionSources != null &&
           (!Array.isArray(receipt.instructionSources) || receipt.instructionSources.length)))
        throw Error('installed_thread_evidence_rejected');
      thread = t.id;
      return thread;
    } catch (error) { wire.close(); throw error; }
    finally { busy = false; }
  }
  async function sendTurn({threadId,requestId,question,signal:callSignal},trial) {
    if ((!chatIsolationVerified && !trial) || chatConfigRejected || closed || !thread || threadId !== thread || busy || turns >= 2 ||
        typeof question !== 'string' || !question.trim() || Buffer.byteLength(question) > 4000)
      throw Error('installed_turn_unavailable');
    busy = true;
    let watch;
    try {
      if (!await checkChatConfig(callSignal)) return null;
      callSignal.throwIfAborted();
      turns++;
      watch = waitForTurn(wire,thread,deadlineMs,callSignal);
      const ack = await wire.call('turn/start',{
        threadId:thread,cwd,approvalPolicy:NO_APPROVAL,sandboxPolicy:READ_ONLY,
        environments:[],
        input:[{type:'text',text:question,text_elements:[]}],
      },callSignal);
      watch.bind(ack.turn?.id);
      const response = await watch.result;
      if (callSignal.aborted || closed || !wire.available) throw Error('installed_turn_unconfirmed');
      return {threadId,requestId,answer:response.answer};
    } catch (error) { wire.close(); throw error; }
    finally { busy = false; watch?.close(); }
  }

  let begun = false, loginId;
  const loginRpc = {
    async start() {
      if (begun) throw Error('installed_login_busy');
      begun = true;
      const info = await wire.call('initialize',{clientInfo:{name:'mad_bi',version:'1.0'},
        ...((chatIsolationVerified || allowFixedTrial) && {capabilities:{experimentalApi:true}})},signal);
      if (info.codexHome !== spec.env.CODEX_HOME || info.platformFamily !== 'unix' ||
          typeof info.platformOs !== 'string' || typeof info.userAgent !== 'string')
        throw codexLoginFailure('initialize','mismatch');
      wire.initialized();
      const initial = await wire.call('account/read',{refreshToken:false},signal);
      if (initial.requiresOpenaiAuth !== true || initial.account != null)
        throw codexLoginFailure('account_read','mismatch');
      wire.setNotice((method,params) => {
        if (method !== 'account/login/completed' || !loginId)
          throw Error('installed_login_notice_rejected');
        if (params.loginId !== loginId) return;
        loginId = undefined;
        callbackSeen = params.success === true && params.error == null;
        notifyCompletion(callbackSeen);
      });
      const result = await wire.call('account/login/start',{type:'chatgpt'},signal);
      const url = officialCodexAuthUrl(result.authUrl);
      if (result.type !== 'chatgpt' || typeof result.loginId !== 'string' || !loginUuid.test(result.loginId) || !url)
        throw codexLoginFailure('login_url','rejected');
      loginId = result.loginId;
      return url;
    },
    async readAccount() {
      if (!callbackSeen) throw codexLoginFailure('account_read','rejected');
      const data = await wire.call('account/read',{refreshToken:false},signal);
      if (data.requiresOpenaiAuth !== true || data.account?.type !== 'chatgpt')
        throw codexLoginFailure('account_read','mismatch');
      signedIn = true;
      return true;
    },
    async logout() {
      if (!signedIn) throw Error('installed_account_unconfirmed');
      signedIn = false;
      await wire.call('account/logout',{},signal);
    },
    async close() { wire.close(); await release(); },
  };
  return {chatRuntime,close:loginRpc.close,bindLoginCallbacks({onLost,onCompletion}) {
    notifyLoss = onLost;
    notifyCompletion = onCompletion;
    return loginRpc;
  }};
}
