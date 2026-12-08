// Only the signed native bootstrap populates this private, per-app socket.
import {lstatSync} from 'node:fs';
import {connect} from 'node:net';
import {basename, dirname, join} from 'node:path';
import {PassThrough} from 'node:stream';
import {codexLoginFailure, codexLoginFailureStage, markLoginCleanupUnconfirmed} from './codex-login-stage.server.mjs';

const maxData = 16384;
const rootPattern = /^\/private\/tmp\/madbi-app-codex\.[A-Za-z0-9]{6}$/;
const leafPattern = /^madbi-codex-[A-Za-z0-9]{6}$/;
const refusal = {4:'native_connect',6:'native_scope',7:'native_binary',8:'native_spawn'};
const failure = (step='native_connect',cause='closed') => codexLoginFailure(step,cause);

async function withDeadline(promise, timeout, step) {
  let timer;
  const expired = new Promise((_,reject) => { timer=setTimeout(()=>reject(failure(step,'timeout')),timeout); });
  try { return await Promise.race([promise,expired]); }
  finally { clearTimeout(timer); }
}

export function nativeCodexLaunchConfiguration(env=process.env) {
  if (env.MADBI_CODEX_LOGIN_NATIVE !== '1') return null;
  const socketPath = env.MADBI_APP_CODEX_SOCKET;
  const executable = env.MADBI_APP_CODEX_INSTALL_ENTRY;
  if (typeof socketPath !== 'string' || typeof executable !== 'string' ||
      !executable.startsWith('/') || !executable.endsWith('/.local/bin/codex') ||
      basename(socketPath) !== 'rpc.sock') return null;
  const workRoot=dirname(socketPath);
  if (!rootPattern.test(workRoot) || join(workRoot,'rpc.sock') !== socketPath) return null;
  try {
    const root=lstatSync(workRoot);
    const endpoint=lstatSync(socketPath);
    if (!root.isDirectory() || (root.mode&0o777)!==0o700 || root.uid!==process.getuid() ||
        !endpoint.isSocket() || (endpoint.mode&0o777)!==0o600 || endpoint.uid!==root.uid) return null;
  } catch { return null; }
  return {workRoot,executable,launch:createNativeCodexLauncher(socketPath,workRoot,executable)};
}

export function createNativeCodexLauncher(socketPath,workRoot,executable) {
  return async (spec,signal) => {
    signal.throwIfAborted();
    const leaf=basename(dirname(spec.cwd));
    const root=join(workRoot,leaf);
    if (!leafPattern.test(leaf) || spec.cwd!==join(root,'work') ||
        spec.executable!==executable || spec.env.CODEX_HOME!==join(root,'home','.codex') ||
        spec.env.HOME!==join(root,'home') || spec.env.TMPDIR!==join(root,'tmp'))
      throw failure('native_scope','mismatch');

    const connection=connect({path:socketPath,allowHalfOpen:true});
    const input=new PassThrough();
    let bytes=Buffer.alloc(0), alive=false, deliveredOutput=false, terminal=false, closing, first;
    input.on('error',()=>{}); // An early terminal frame can arrive before RPC attaches.
    const ready=Promise.withResolvers(), reaped=Promise.withResolvers();
    void ready.promise.catch(()=>{});
    void reaped.promise.catch(()=>{});
    function lost() {
      if (terminal) return;
      terminal=true;
      first ??= failure();
      ready.reject(first);
      reaped.reject(failure('cleanup','closed'));
      input.end();
      connection.destroy();
    }
    function close() {
      return closing ??= (async()=>{
        signal.removeEventListener('abort',abort);
        connection.end();
        try { await withDeadline(reaped.promise,3000,'cleanup'); }
        finally { connection.destroy(); input.end(); }
      })();
    }
    const abort=()=>{void close().catch(()=>{});};
    connection.once('error',lost);
    connection.once('close',lost);
    connection.once('end',lost);
    connection.once('connect',()=>connection.write(`OPEN ${leaf}\n`));
    connection.on('data',chunk=>{
      if (terminal) return;
      bytes=Buffer.concat([bytes,chunk]);
      while (bytes.length>=5) {
        const type=bytes[0], length=bytes.readUInt32BE(1);
        if (length>maxData || (type!==2 && length)) return lost();
        if (bytes.length<length+5) return;
        const data=bytes.subarray(5,length+5);
        bytes=bytes.subarray(length+5);
        if (type===1 && !alive) {
          alive=true;
          ready.resolve();
        } else if (type===2 && alive && length) {
          deliveredOutput=true;
          if (!input.write(data)) {
            connection.pause();
            input.once('drain',()=>connection.resume());
          }
        } else if ((alive && (type===3 || (type===9 && !deliveredOutput))) ||
            (Object.hasOwn(refusal,type) && !alive)) {
          if (bytes.length) return lost();
          terminal=true;
          reaped.resolve();
          if (!alive) ready.reject(failure(refusal[type],'rejected'));
          if (type===9) {
            first=failure('native_spawn','exited_before_output');
            input.destroy(first);
          } else input.end();
          return;
        } else {
          first ??= type===5 ? failure('cleanup','rejected') : failure('native_connect','protocol_error');
          return lost();
        }
      }
    });
    signal.addEventListener('abort',abort,{once:true});
    if (signal.aborted) abort();
    try {
      await withDeadline(ready.promise,4500,'native_connect');
      if (first) throw first;
      signal.throwIfAborted();
    } catch (error) {
      try { await close(); } catch (cleanupError) {
        throw markLoginCleanupUnconfirmed(codexLoginFailureStage(error) ? error : cleanupError);
      }
      throw codexLoginFailureStage(error) ? error : failure();
    }
    return {input,output:connection,close};
  };
}
