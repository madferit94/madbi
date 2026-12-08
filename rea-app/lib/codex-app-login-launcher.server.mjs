import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { accessSync, createReadStream, existsSync, realpathSync, statSync, constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { isAbsolute, join } from 'node:path';

const sandboxExec='/usr/bin/sandbox-exec';
const officialAuthHost='auth.openai.com';
const callbackPorts=[1455,1457];
const pinnedDigest='39acf979729dd290f9a24ee38b2914e036c91b65952872e28ae2a6b88a7db7c1';
const installedBinary='.local/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex';
const externalBinaryPaths=['/opt/homebrew/bin/codex','/usr/local/bin/codex'];
const args=['app-server','--listen','stdio://','-c','cli_auth_credentials_store="ephemeral"'];
const cleanedLaunchFailures=new WeakSet();

export function wasCleanAppLoginLaunchFailure(error) {
  return cleanedLaunchFailures.has(error);
}

function sameSecret(a,b) {
  return typeof a === 'string' && Buffer.byteLength(a) === b.length &&
    timingSafeEqual(Buffer.from(a),b);
}

// Only an authenticated loopback CONNECT to the official OAuth host is supported.
// It stays sealed through process startup and until the RPC validates the login URL.
async function openAuthRelay(dial) {
  const secret=randomBytes(32).toString('hex');
  const expected=Buffer.from('Basic '+Buffer.from('app:'+secret).toString('base64'));
  const sockets=new Set();
  let enabled=false;
  let closed;
  let accepting=true;

  function track(socket) {
    sockets.add(socket);
    socket.on('error',()=>socket.destroy());
    socket.once('close',()=>sockets.delete(socket));
  }

  const server=createServer({headersTimeout:4000,requestTimeout:5000},(_request,response)=>{
    response.writeHead(405,{connection:'close'}).end();
  });
  server.maxConnections=8;
  server.on('connection',track);
  server.on('connect',(request,client,head)=>{
    if (!accepting || !enabled || request.url !== officialAuthHost+':443' ||
        !sameSecret(request.headers['proxy-authorization'],expected)) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    let upstream;
    try { upstream=dial(officialAuthHost,443); }
    catch { client.destroy(); return; }
    track(upstream);
    const connectTimer=setTimeout(()=>upstream.destroy(),5000);
    upstream.once('close',()=>{clearTimeout(connectTimer);client.destroy();});
    client.once('close',()=>upstream.destroy());
    upstream.once('connect',()=>{
      clearTimeout(connectTimer);
      if (client.destroyed || !accepting) return upstream.destroy();
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  // Any later server error makes the relay unavailable without propagating data.
  server.on('error',()=>{void close().catch(()=>{});});
  const port=server.address().port;
  function close() {
    if (closed) return closed;
    accepting=false;
    enabled=false;
    for (const socket of sockets) socket.destroy();
    closed=new Promise((resolve,reject)=>server.close(error=>error ? reject(error) : resolve()));
    return closed;
  }
  return {port,url:`http://app:${secret}@127.0.0.1:${port}`,
    enable(){if (!accepting) throw Error('oauth_relay_closed');enabled=true;},
    disable(){enabled=false;for (const socket of sockets) socket.destroy();},close};
}

function seatbelt(root, binary, relayPort, incoming) {
  const file=JSON.stringify(binary);
  const app=JSON.stringify(root);
  const receive=incoming.map(port=>`(allow network-bind network-inbound (local ip "localhost:${port}"))`).join('\n');
  return `(version 1)
(allow default)
(deny network*)
${receive}
(allow network-outbound (remote ip "localhost:${relayPort}"))
(deny process-fork)
(deny process-exec)
(allow process-exec (literal ${file}))
(deny file-write*)
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data file-write* (subpath ${app}))`;
}

async function hashFile(file,signal) {
  const hash=createHash('sha256');
  for await (const bytes of createReadStream(file,{signal})) hash.update(bytes);
  return hash.digest('hex');
}

export async function stagePinnedCodexBinary(sources, binary, digest, signal) {
  for (const source of sources) {
    signal.throwIfAborted();
    try {
      await copyFile(source,binary,constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    } catch (error) {
      if (['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) continue;
      throw error;
    }
    if (await hashFile(binary,signal) === digest) return;
    await rm(binary);
  }
  throw Error('codex_binary_pin_mismatch');
}

function ownsExit(child) {
  const status=new Promise(resolve=>child.once('close',resolve));
  // There is no process-group kill. Seatbelt forbids the owned executable from forking.
  const wait=ms=>new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),ms);
    status.then(()=>{clearTimeout(timer);resolve(true);});
  });
  return async()=>{
    if (child.exitCode !== null || child.signalCode !== null) {
      if (await wait(400)) return;
      throw Error('app_login_process_close_unconfirmed');
    }
    child.stdin.destroy();
    child.kill('SIGTERM');
    if (await wait(450)) return;
    child.kill('SIGKILL');
    if (await wait(650)) return;
    throw Error('app_login_process_close_unconfirmed');
  };
}

// Trusted composition only. Arguments and dial are never supplied by an HTTP client.
export function createAppLoginLauncher({source, sources=[source], digest, command=args, ports=callbackPorts,
  dial=(host,port)=>connect({host,port}), tempRoot=tmpdir()}) {
  return async function open(signal) {
    signal.throwIfAborted();
    const root=await mkdtemp(join(await realpath(tempRoot),'madbi-codex-login-'));
    let relay, closeChild, cleaned;
    function close() {
      if (cleaned) return cleaned;
      cleaned=(async()=>{
        const results=await Promise.allSettled([relay?.close(),closeChild?.()]);
        if (results.some(result=>result.status==='rejected')) throw Error('app_login_cleanup_unconfirmed');
        await rm(root,{recursive:true,force:true});
      })();
      return cleaned;
    }
    try {
      const home=join(root,'home');
      const codexHome=join(home,'.codex');
      const work=join(root,'work');
      const temp=join(root,'tmp');
      const binary=join(root,'runner');
      for (const path of [home,codexHome,work,temp]) await mkdir(path,{mode:0o700});
      await stagePinnedCodexBinary(sources,binary,digest,signal);
      await chmod(binary,0o500);
      relay=await openAuthRelay(dial);
      if (ports.includes(relay.port)) throw Error('oauth_relay_port_conflict');
      signal.throwIfAborted();
      const child=spawn(sandboxExec,['-p',seatbelt(root,binary,relay.port,ports),binary,...command],{
        cwd:work,env:{HOME:home,CODEX_HOME:codexHome,TMPDIR:temp,PATH:'/usr/bin:/bin',HTTPS_PROXY:relay.url},
        stdio:['pipe','pipe','ignore'],shell:false,
      });
      // Keep owning stream errors after the RPC reader is detached.
      child.stdin.on('error',()=>{});
      child.stdout.on('error',()=>{});
      closeChild=ownsExit(child);
      await once(child,'spawn');
      child.on('error',()=>{});
      signal.throwIfAborted();
      return {input:child.stdout,output:child.stdin,codexHome,enableAuth:relay.enable,disableAuth:relay.disable,close};
    } catch (error) {
      await close();
      const failure=Error('app_login_launch_failed_cleanly',{cause:error});
      cleanedLaunchFailures.add(failure);
      throw failure;
    }
  };
}

function executableFile(candidate) {
  try {
    const resolved=realpathSync(candidate);
    if (!statSync(resolved).isFile()) return null;
    accessSync(resolved,constants.X_OK);
    return resolved;
  } catch {
    return null;
  }
}

const bundledPath = /\.app(?:\/|$)/i;

// Finder can supply a minimal PATH and the native wrapper replaces HOME.
// Use only fixed external locations plus an explicit trusted absolute path.
export function installedCodexBinaryPaths({accountHome,provisioned,candidate=executableFile}) {
  const requested=provisioned ? [provisioned] : [
    ...(typeof accountHome === 'string' && isAbsolute(accountHome)
      ? [join(accountHome,installedBinary), join(accountHome,'.local/bin/codex')] : []),
    ...externalBinaryPaths,
  ];
  const paths=new Set();
  for (const path of requested) {
    if (!isAbsolute(path) || bundledPath.test(path)) continue;
    const resolved=candidate(path);
    if (resolved && isAbsolute(resolved) && !bundledPath.test(resolved)) paths.add(resolved);
  }
  return [...paths];
}

export function installedAppLoginLauncher() {
  if (process.platform!=='darwin' || process.arch!=='arm64' || !existsSync(sandboxExec)) return null;
  let accountHome;
  try { accountHome=userInfo().homedir; }
  catch { /* Explicit and fixed system paths remain usable. */ }
  const sources=installedCodexBinaryPaths({accountHome,provisioned:process.env.MADBI_CODEX_LOGIN_BINARY});
  return sources.length ? createAppLoginLauncher({sources,digest:pinnedDigest}) : null;
}
