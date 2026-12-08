import { isAbsolute } from 'node:path';

const maxFrameBytes = 64 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const notices = new Set(['configWarning','warning','deprecationNotice','remoteControl/status/changed','account/updated']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function officialCodexAuthUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/oauth/authorize' ||
        url.username || url.password || url.hash) return null;
    const params=url.searchParams;
    for (const name of ['redirect_uri','response_type','client_id','state','code_challenge','code_challenge_method']) {
      if (params.getAll(name).length !== 1 || !params.get(name)) return null;
    }
    if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256') return null;
    const callback=new URL(params.get('redirect_uri'));
    if (callback.protocol !== 'http:' || callback.hostname !== '127.0.0.1' ||
      !callback.port || Number(callback.port) < 1024 || callback.pathname !== '/auth/callback' ||
      callback.search || callback.hash || callback.username || callback.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Only an exclusive, preapproved transport may be passed in. The transport must
// own stream errors through close and prove the app-owned home independently.
export function createAppLoginRpc(transport, { requestMs, onCompletion, onLost }) {
  const {input,output,codexHome}=transport;
  if (typeof codexHome !== 'string' || !isAbsolute(codexHome)) throw Error('invalid_app_home');
  let partial = Buffer.alloc(0);
  let nextId = 0;
  let pending;
  let stopped = false;
  let loginId;
  let begun = false;
  let signedIn = false;
  let closed;
  const decoder = new TextDecoder('utf-8',{fatal:true});

  function finishPending(error, value) {
    if (!pending) return;
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    if (error) current.reject(Error('protocol_unconfirmed'));
    else current.resolve(value);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    finishPending(true);
    input.off('data', data);
    input.off('end', lose);
    input.off('close', lose);
    input.off('error', lose);
    output.off('error', lose);
    output.off('close', lose);
  }
  function lose() {
    if (stopped) return;
    stop();
    onLost();
  }
  function handle(frame) {
    if (!object(frame)) return lose();
    if (Object.hasOwn(frame,'id')) {
      if (Object.hasOwn(frame,'method') || !pending || frame.id !== pending.id || pending.acknowledged ||
          Object.hasOwn(frame,'error') || !object(frame.result)) return lose();
      const value=pending.project(frame.result);
      if (value === null) return lose();
      if (pending.waitForSignedOut) pending.acknowledged=true;
      else finishPending(false,value);
      return;
    }
    if (frame.method === 'account/login/completed') {
      if (!loginId) return lose();
      if (frame.params?.loginId !== loginId) return;
      loginId=undefined;
      if (frame.params.success === true && (frame.params.error === null || frame.params.error === undefined)) {
        signedIn=true;
        onCompletion(true);
      } else if (frame.params.success === false) onCompletion(false);
      else lose();
      return;
    }
    if (!notices.has(frame.method) || !object(frame.params)) return lose();
    // A foreground app-only login owns the process and does not answer requests.
    // Ignore benign metadata except an observed auth mode change once signed in.
    if (frame.method === 'account/updated') {
      if (pending?.waitForSignedOut && pending.acknowledged) {
        if (frame.params.authMode === null) finishPending(false,true);
        else lose();
      } else if (signedIn && frame.params.authMode !== 'chatgpt') lose();
    }
  }
  function data(chunk) {
    const bytes=Buffer.from(chunk);
    let offset=0;
    try {
      while (!stopped && offset < bytes.length) {
        const end=bytes.indexOf(10,offset);
        const part=bytes.subarray(offset,end < 0 ? bytes.length : end);
        if (partial.length + part.length > maxFrameBytes) return lose();
        partial=Buffer.concat([partial,part]);
        if (end < 0) return;
        const frame=JSON.parse(decoder.decode(partial));
        partial=Buffer.alloc(0);
        offset=end+1;
        handle(frame);
      }
    } catch {
      lose();
    }
  }
  function write(frame) {
    output.write(JSON.stringify(frame)+'\n', error => { if (error) lose(); });
  }
  function exchange(method, params, project, waitForSignedOut=false) {
    if (stopped || pending) return Promise.reject(Error('protocol_unavailable'));
    const id=++nextId;
    return new Promise((resolve,reject)=>{
      pending={id,resolve,reject,project,waitForSignedOut,timer:setTimeout(lose,requestMs)};
      try { write({id,method,...(params ? {params} : {})}); }
      catch { lose(); }
    });
  }
  input.on('data',data);
  input.on('end',lose);
  input.on('close',lose);
  input.on('error',lose);
  output.on('error',lose);
  output.on('close',lose);

  return {
    async start() {
      if (begun) throw Error('already_started');
      begun = true;
      await exchange('initialize',{clientInfo:{name:'mad_bi',version:'1.0'}},result=>
        result.codexHome === codexHome && result.platformFamily === 'unix' &&
        typeof result.platformOs === 'string' && typeof result.userAgent === 'string' ? true : null);
      if (stopped) throw Error('protocol_unavailable');
      write({method:'initialized'});
      return exchange('account/login/start',{type:'chatgpt'},result=>{
        const authUrl=officialCodexAuthUrl(result.authUrl);
        if (result.type !== 'chatgpt' || typeof result.loginId !== 'string' ||
            !uuid.test(result.loginId) || !authUrl) return null;
        loginId=result.loginId;
        return authUrl;
      });
    },
    logout() {
      if (!signedIn) return Promise.reject(Error('not_signed_in'));
      // Logout can publish a signed-out account notification next to its reply.
      signedIn=false;
      return exchange('account/logout',null,result=>Object.keys(result).length===0 ? true : null,true);
    },
    close() {
      stop();
      return closed ??= Promise.resolve().then(()=>transport.close());
    },
  };
}
