// One server-owned stdio connection. The transport owner must terminate its
// child on close. This module never answers agent-initiated RPC requests.
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, realpath, rm} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';

const metadata = new Set(['available_commands_update','usage_update','config_option_update','session_info_update']);
const flags = ['acp','--stdio','--sandbox','--disable-telemetry','--include-default-customizations=false'];

function wire(transport) {
  const {input,output} = transport; // input reads agent stdout, output writes agent stdin.
  let serial = 0, pending, ended = false, sid;
  let tail = Buffer.alloc(0);
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let closed;
  function stop() {
    ended = true;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(Error('acp_unconfirmed'));
      pending = undefined;
    }
    closed ??= Promise.resolve().then(()=>transport.close());
    closed.catch(()=>{}); // close() also exposes cleanup failure to the owner.
    return closed;
  }
  function handle(frame) {
    if (frame?.jsonrpc !== '2.0') return stop();
    if (Object.hasOwn(frame,'method')) {
      if (Object.hasOwn(frame,'id') || frame.method !== 'session/update' ||
          !sid || frame.params?.sessionId !== sid) return stop();
      const update = frame.params.update;
      if (metadata.has(update?.sessionUpdate)) return;
      if (pending?.method !== 'session/prompt' || update?.content?.type !== 'text' ||
          typeof update.content.text !== 'string') return stop();
      if (update.sessionUpdate === 'agent_thought_chunk') return;
      if (update.sessionUpdate !== 'agent_message_chunk') return stop();
      pending.bytes += Buffer.byteLength(update.content.text);
      if (pending.bytes > 65536) return stop();
      pending.text += update.content.text;
      return;
    }
    if (!pending || frame.id !== pending.id || Object.hasOwn(frame,'error') ||
        !frame.result || typeof frame.result !== 'object' || Array.isArray(frame.result)) return stop();
    if (pending.method === 'session/new') {
      const {sessionId,modes} = frame.result;
      if (typeof sessionId !== 'string' || !sessionId.trim() || Buffer.byteLength(sessionId)>256 ||
          (modes && !['default','plan'].includes(modes.currentModeId))) return stop();
      sid = sessionId;
    }
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    current.resolve({result:frame.result,text:current.text});
  }
  function onData(chunk) {
    try {
      const bytes = Buffer.from(chunk);
      for (let offset = 0; offset < bytes.length && !ended;) {
        const end = bytes.indexOf(10,offset);
        const part = bytes.subarray(offset,end < 0 ? bytes.length : end);
        if (tail.length + part.length > 65536) return void stop();
        tail = Buffer.concat([tail,part]);
        if (end < 0) return;
        const line = decoder.decode(tail);
        tail = Buffer.alloc(0);
        handle(JSON.parse(line));
        offset = end + 1;
      }
    } catch { void stop(); }
  }
  input.on('data',onData);
  input.once('end',stop);
  input.once('close',stop);
  input.on('error',stop);
  output.once('close',stop);
  output.on('error',stop);

  function request(method,params) {
    if (ended || pending) throw Error('acp_unavailable');
    const id = ++serial;
    return new Promise((resolve,reject)=>{
      pending = {id,method,resolve,reject,text:'',bytes:0,timer:setTimeout(stop,45000)};
      try { output.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n',err=>{if (err) void stop();}); }
      catch { void stop(); }
    });
  }
  return {request,stop,get alive(){return !ended;}};
}

// Construct once per app owner in an administrator-assigned private state
// directory. A future login launcher must authenticate this profile explicitly.
// launchAuthenticated is a trusted server capability, never a request field.
export async function createAntigravityAppSession(stateParent, launchAuthenticated) {
  if (!isAbsolute(stateParent) || typeof launchAuthenticated !== 'function') throw Error('launcher_unconfigured');
  const root = await mkdtemp(join(await realpath(stateParent),'madbi-ag-'));
  const home = join(root,'home'), cwd = join(root,'work'), tmp = join(root,'tmp');
  try {
    for (const directory of [home,cwd,tmp]) await mkdir(directory,{mode:0o700});
  } catch (error) { await rm(root,{recursive:true}); throw error; }
  const profile = Object.freeze({HOME:home,TMPDIR:tmp,PATH:'/usr/bin:/bin',
    XDG_CONFIG_HOME:join(home,'config'),XDG_DATA_HOME:join(home,'data'),XDG_CACHE_HOME:join(home,'cache')});
  let channel, appId, acpId, opening, busy = false, disposed = false, cleanup;
  const used = new Set();
  async function initialize() {
    const transport = await launchAuthenticated({cwd,env:profile,args:[...flags]});
    channel = wire(transport);
    if (disposed) throw Error('session_closed');
    const init = await channel.request('initialize',{protocolVersion:1,
      clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false}});
    if (init.result.protocolVersion !== 1) throw Error('acp_version');
    const {result} = await channel.request('session/new',{cwd,mcpServers:[]});
    acpId = result.sessionId;
    appId = randomUUID();
    return appId;
  }
  return {
    // For the same owner's separate, explicit official login handler only.
    profile,
    async open() {
      if (disposed || (channel && !channel.alive)) throw Error('session_closed');
      if (appId) return appId;
      opening ??= initialize().catch(async error=>{
        disposed = true;
        await channel?.stop();
        throw error;
      });
      return opening;
    },
    async send(sessionId,requestId,question) {
      if (disposed || !appId || sessionId !== appId || !channel?.alive) throw Error('session_unavailable');
      if (busy || used.has(requestId)) throw Error('duplicate_or_busy');
      if (typeof requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId) ||
          typeof question !== 'string' || !question.trim() || Buffer.byteLength(question)>4000) throw Error('invalid_question');
      used.add(requestId);
      busy = true;
      try {
        const {result,text} = await channel.request('session/prompt',{
          sessionId:acpId,prompt:[{type:'text',text:question}]});
        if (disposed || !channel.alive || result.stopReason !== 'end_turn' || !text.trim()) throw Error('answer_unconfirmed');
        return {sessionId:appId,requestId,answer:text};
      } catch (error) { await channel.stop(); throw error; }
      finally { busy = false; }
    },
    close() {
      disposed = true;
      cleanup ??= (async()=>{
        if (channel) await channel.stop();
        await opening?.catch(()=>{});
        if (channel) await channel.stop();
        await rm(root,{recursive:true,force:true});
      })();
      return cleanup;
    },
  };
}
