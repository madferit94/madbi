// MadBI agent bridge. Started by the Mac app outside the analysis server's
// network sandbox so the official Codex, Claude Code and Antigravity CLIs can
// use this Mac's existing sign-ins (like Paseo). It listens only on 127.0.0.1,
// answers only requests carrying the per-launch token, and exits when the app
// closes its stdin.
//
// Every CLI runs in an empty work folder with tools off or read-only, and API
// key variables are removed so usage always counts against the signed-in plan.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const port = Number(process.env.MADBI_BRIDGE_PORT);
const token = process.env.MADBI_BRIDGE_TOKEN || '';
const home = os.homedir();
const work = process.env.MADBI_AGENT_WORK || path.join(os.tmpdir(), 'madbi-agent-work');
if (!Number.isInteger(port) || port < 1024 || port > 65535 || token.length < 32) {
  process.stderr.write('agent bridge: missing port or token\n');
  process.exit(2);
}
fs.mkdirSync(work, { recursive: true, mode: 0o700 });

const bin = path.join(home, '.local/bin');
const PATH = [bin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
const SECRET_KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY',
  'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'MADBI_BRIDGE_TOKEN'];
function childEnv() {
  const env = { ...process.env, HOME: home, PATH, NO_COLOR: '1', TERM: 'dumb' };
  for (const key of SECRET_KEYS) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith('MADBI_') || key.startsWith('NEXT_')) delete env[key];
  return env;
}
function which(name) {
  for (const dir of PATH.split(':')) {
    const file = path.join(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); return file; } catch {}
  }
  return null;
}
function run(file, args, timeout = 8000) {
  return new Promise(resolve => execFile(file, args, { env: childEnv(), cwd: work, timeout },
    (error, stdout, stderr) => resolve({ ok: !error, out: String(stdout) + String(stderr) })));
}

const AGENTS = {
  codex: { label: 'Codex', bin: 'codex' },
  claude: { label: 'Claude Code', bin: 'claude' },
  antigravity: { label: 'Antigravity', bin: 'agy' },
};
// Same choices Paseo offers per agent. 'chat' = answer only, no tools.
const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  antigravity: ['low', 'medium', 'high', 'xhigh', 'max'] };
const MODES = { claude: ['chat', 'plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'],
  codex: ['chat', 'workspace', 'full'], antigravity: ['plan', 'accept-edits', 'auto'] };
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,63}$/;
const AGY_MODEL = /^[A-Za-z0-9][A-Za-z0-9 .()-]{0,63}$/;   // e.g. "Gemini 4 Neon (High)"

// Antigravity has no list command; asking for an unknown model prints the
// available ones without sending anything to a model.
// The last list is kept on disk so the panel can show it at once; it is
// refreshed in the background when older than ten minutes.
const agyCache = path.join(work, 'antigravity-models.json');
let agyModels = (() => { try { const c = JSON.parse(fs.readFileSync(agyCache, 'utf8'));
  return Array.isArray(c.list) && c.list.every(n => AGY_MODEL.test(n)) ? { at: 0, list: c.list } : { at: 0, list: null }; }
  catch { return { at: 0, list: null }; } })();
let agyLoading = null;
function antigravityModels() {
  if (agyModels.list) {
    if (Date.now() - agyModels.at > 10 * 60 * 1000 && !agyLoading) loadAntigravityModels();
    return Promise.resolve(agyModels.list);
  }
  return agyLoading ?? loadAntigravityModels();
}
function loadAntigravityModels() {
  const file = which('agy');
  if (!file) return Promise.resolve([]);
  return agyLoading = new Promise(resolve => {
    const child = spawn(file, ['--print=.', '--output-format', 'text', '--model', 'madbi-list-models'],
      { cwd: work, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', c => { out += c; }); child.stderr.on('data', c => { out += c; });
    const timer = setTimeout(() => child.kill('SIGTERM'), 30000);
    child.on('close', () => {
      clearTimeout(timer);
      const at = out.indexOf('Available models:');
      const list = at < 0 ? [] : out.slice(at).split('\n').slice(1).map(l => l.trim())
        .filter(l => l && AGY_MODEL.test(l)).slice(0, 80);
      if (list.length) {
        agyModels = { at: Date.now(), list };
        try { fs.writeFileSync(agyCache, JSON.stringify({ list }), { mode: 0o600 }); } catch {}
      }
      agyLoading = null;
      resolve(agyModels.list ?? list);
    });
  });
}
const SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{7,79}$/;

async function status() {
  const out = {};
  for (const [id, agent] of Object.entries(AGENTS)) {
    const file = which(agent.bin);
    const item = { label: agent.label, installed: Boolean(file), signedIn: null, detail: '' };
    if (file && id === 'claude') {
      const r = await run(file, ['auth', 'status', '--text']);
      const method = /Login method:\s*(.+)/.exec(r.out)?.[1]?.trim();
      item.signedIn = Boolean(r.ok && method);
      item.detail = method || '로그인 필요';
    } else if (file && id === 'codex') {
      const r = await run(file, ['login', 'status']);
      item.signedIn = r.ok && /logged in/i.test(r.out);
      item.detail = (r.out.split('\n').find(line => line.trim()) || '').trim().slice(0, 80);
    } else if (file) {
      item.signedIn = agySignedIn;
      item.detail = agySignedIn ? 'Google 계정 로그인됨' : agySignedIn === false ? '로그인 필요' : '첫 질문 때 로그인 여부를 확인합니다';
    }
    out[id] = item;
  }
  return out;
}

const SYSTEM = 'You are the assistant panel inside MadBI, a local data-analysis app on the user\'s Mac. ' +
  'Answer in Korean unless the user writes in another language. Use only the data the user attaches; ' +
  'if a number is not in the attached data, say you cannot see it instead of guessing. You have no tools here.';

function commandFor(agent, { prompt, session, model, effort, mode, boost }) {
  const file = which(AGENTS[agent].bin);
  if (!file) return null;
  if (agent === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--strict-mcp-config', '--setting-sources', 'project', '--append-system-prompt', SYSTEM];
    if (!mode || mode === 'chat') args.push('--tools', '');
    else args.push('--permission-mode', mode);
    // Fast mode is billed to usage credits on subscription plans.
    if (boost) args.push('--settings', JSON.stringify({ fastMode: true }));
    if (session) args.push('--resume', session);
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    return { file, args, stdin: prompt };
  }
  const text = session ? prompt : SYSTEM + '\n\n' + prompt;
  if (agent === 'codex') {
    const common = ['--json', '--skip-git-repo-check'];
    if (model) common.push('-m', model);
    if (effort) common.push('-c', 'model_reasoning_effort="' + effort + '"');
    const sandbox = { workspace: 'workspace-write', full: 'danger-full-access' }[mode] || 'read-only';
    common.push('-c', 'sandbox_mode="' + sandbox + '"', '-c', 'approval_policy="never"');
    if (boost) common.push('-c', 'service_tier="priority"');
    const args = session ? ['exec', 'resume', ...common, session, '-'] : ['exec', ...common, '-C', work, '-'];
    return { file, args, stdin: text };
  }
  const args = ['--print=' + text, '--output-format', 'stream-json', '--mode', mode || 'plan', '--sandbox',
    '--disable-slash-commands'];
  if (session) args.push('--conversation', session);
  if (model) args.push('--model', model);      // the model name carries its reasoning level
  else if (effort) args.push('--effort', effort);
  return { file, args, stdin: '' };
}

// Context windows: Claude reports its own; Codex lists them in its local model
// cache; Antigravity does not say (tokens are shown without a percentage).
function codexContextWindow(model) {
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(home, '.codex/models_cache.json'), 'utf8'));
    const list = Array.isArray(cache) ? cache : cache.models ?? [];
    let slug = model;
    if (!slug) {
      const config = fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8');
      slug = /^model\s*=\s*"([^"]+)"/m.exec(config)?.[1];
    }
    const found = list.find(m => (m.slug ?? m.id) === slug);
    return Number.isFinite(found?.context_window) ? { window: found.context_window, model: slug } : { window: null, model: slug ?? null };
  } catch { return { window: null, model: model ?? null }; }
}

// Turn each CLI's own event stream into: delta / session / final / login / error / usage.
// `usage.used` is the size of the conversation the model saw on its last call.
// Codex reports cumulative thread totals on turn.completed; the real size of the
// last call (and the model's window) is in its own session log for the thread.
const codexLogs = new Map();
function codexLastCall(threadId) {
  if (!threadId || !/^[A-Za-z0-9-]{8,80}$/.test(threadId)) return null;
  try {
    let file = codexLogs.get(threadId);
    if (!file || !fs.existsSync(file)) {
      const root = path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'sessions');
      file = null;
      for (let back = 0; back < 30 && !file; back++) {
        const d = new Date(Date.now() - back * 86_400_000);
        const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
        const name = fs.existsSync(dir) && fs.readdirSync(dir).find(n => n.endsWith(threadId + '.jsonl'));
        if (name) file = path.join(dir, name);
      }
      if (!file) return null;
      codexLogs.set(threadId, file);
    }
    const size = fs.statSync(file).size, fd = fs.openSync(file, 'r');
    const length = Math.min(size, 256 * 1024), buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length); fs.closeSync(fd);
    const lines = buffer.toString('utf8').split('\n').reverse();
    for (const line of lines) {
      if (!line.includes('"token_count"')) continue;
      try {
        const e = JSON.parse(line), info = (e.payload ?? e).info;
        const last = info?.last_token_usage;
        if (last) return { used: (last.input_tokens ?? 0) + (last.output_tokens ?? 0), window: info.model_context_window ?? null };
      } catch {}
    }
  } catch {}
  return null;
}

function parser(agent, emit, model, resumed) {
  let finalText = '', sessionSent = false, lastCall = null, threadId = resumed ?? null;
  return line => {
    let event;
    try { event = JSON.parse(line); } catch {
      const url = /https:\/\/accounts\.google\.com\/[^\s"']+/.exec(line)?.[0];
      if (url) emit({ type: 'login', url });
      return;
    }
    if (agent === 'claude') {
      if (event.type === 'system' && event.subtype === 'init' && event.session_id) emit({ type: 'session', id: event.session_id });
      const delta = event.type === 'stream_event' && event.event?.type === 'content_block_delta' && event.event.delta;
      if (delta?.type === 'text_delta' && delta.text) { finalText += delta.text; emit({ type: 'delta', text: delta.text }); }
      if (event.type === 'assistant' && event.message?.usage) lastCall = event.message.usage;
      if (event.type === 'result') {
        const modelUsage = Object.values(event.modelUsage ?? {})[0];
        const u = lastCall ?? event.usage;
        if (u) emit({ type: 'usage', used: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0),
          window: modelUsage?.contextWindow ?? null, model: modelUsage?.canonicalModel ?? model ?? null });
        if (event.is_error) emit({ type: 'error', message: String(event.result || event.subtype || 'Claude Code 오류') });
        else emit({ type: 'final', text: typeof event.result === 'string' ? event.result : finalText, session: event.session_id });
      }
    } else if (agent === 'codex') {
      if (event.type === 'thread.started' && event.thread_id) { threadId = event.thread_id; emit({ type: 'session', id: event.thread_id }); }
      if (event.type === 'item.completed' && event.item?.type === 'agent_message' && event.item.text) {
        const piece = (finalText ? '\n\n' : '') + event.item.text;
        finalText += piece;
        emit({ type: 'delta', text: piece });
      }
      if (event.type === 'turn.completed') {
        const info = codexContextWindow(model);
        const real = codexLastCall(threadId);
        if (real) emit({ type: 'usage', used: real.used, window: real.window ?? info.window, model: info.model });
        else if (event.usage) emit({ type: 'usage', used: (event.usage.input_tokens ?? 0) + (event.usage.output_tokens ?? 0), window: info.window, model: info.model, approximate: true });
        emit({ type: 'final', text: finalText });
      }
      if (event.type === 'turn.failed' || event.type === 'error')
        emit({ type: 'error', message: String(event.error?.message || event.message || 'Codex 오류') });
    } else {
      const result = event.event === 'result' && event.result;
      if (result) {
        if (result.conversation_id) emit({ type: 'session', id: result.conversation_id });
        if (result.usage) emit({ type: 'usage', used: result.usage.total_tokens ?? ((result.usage.input_tokens ?? 0) + (result.usage.output_tokens ?? 0)),
          window: null, model: model ?? null });
        if (result.status === 'ERROR' || result.error) emit({ type: 'error', message: String(result.error || 'Antigravity 오류') });
        else emit({ type: 'final', text: String(result.response ?? finalText) });
      } else {
        const step = event.event === 'step_update' && event.step_update;
        if (step?.step_type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta) {
          finalText += step.text_delta; emit({ type: 'delta', text: step.text_delta });
        }
        if (step?.conversation_id && !sessionSent) { sessionSent = true; emit({ type: 'session', id: step.conversation_id }); }
      }
    }
  };
}

// Learned from the last Antigravity run and kept across launches.
const agyStateFile = path.join(work, 'antigravity-signed-in.json');
let agySignedIn = (() => { try { const v = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).signedIn; return typeof v === 'boolean' ? v : null; } catch { return null; } })();
function rememberAgy(value) { agySignedIn = value; try { fs.writeFileSync(agyStateFile, JSON.stringify({ signedIn: value }), { mode: 0o600 }); } catch {} }
const busy = new Set();
const waiting = new Map();   // turn id -> CLI waiting for a pasted sign-in code
function turn(request, response, body) {
  const agent = body.agent;
  if (!AGENTS[agent] || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 200_000 ||
      (body.session != null && !SESSION.test(body.session)) ||
      (body.model != null && !(agent === 'antigravity' ? AGY_MODEL : MODEL).test(body.model)) ||
      (body.effort != null && !EFFORTS[agent].includes(body.effort)) ||
      (body.mode != null && !MODES[agent].includes(body.mode)) || (body.boost != null && typeof body.boost !== 'boolean') ||
      (body.boost && agent === 'antigravity'))
    return send(response, 400, { error: '요청 형식을 확인해 주세요.' });
  const key = agent + ':' + (body.session || 'new:' + crypto.randomUUID());
  if (busy.has(key) || busy.size >= 3) return send(response, 429, { error: '이전 답변이 끝난 뒤 다시 보내 주세요.' });
  const command = commandFor(agent, body);
  if (!command) return send(response, 404, { error: AGENTS[agent].label + ' CLI가 이 Mac에 설치돼 있지 않습니다.' });
  busy.add(key);
  const turnId = crypto.randomUUID();
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  let open = true, sawFinal = false, sawError = false, stderr = '';
  const emit = event => {
    if (event.type === 'error' && /authenticat|log ?in|sign ?in/i.test(event.message)) event = { ...event, login: true };
    // Plan limits read the same for every CLI: say so plainly, keep the original text.
    if (event.type === 'error' && /usage limit|rate.?limit|limit reached|hit your .*limit|quota|resource.?exhausted|\b429\b|too many requests/i.test(event.message || ''))
      event = { ...event, limit: true, message: `${AGENTS[agent].label} 사용 한도에 걸렸습니다. 다른 에이전트로 바꾸거나 한도가 풀린 뒤 다시 시도하세요. (원문: ${String(event.message).slice(0, 200)})` };
    if (event.type === 'final') { sawFinal = true; if (agent === 'antigravity' && agySignedIn !== true) rememberAgy(true); }
    if (event.type === 'error' && event.login && agent === 'antigravity') rememberAgy(false);
    if (event.type === 'error') sawError = true;
    if (event.type === 'login') {
      if (waiting.has(turnId)) return;              // one sign-in prompt per turn
      if (!/^https:\/\/accounts\.google\.com\//.test(event.url)) return;
      execFile('/usr/bin/open', [event.url], () => {});
      waiting.set(turnId, child);
      event = { type: 'login', turn: turnId };       // the URL itself stays in the bridge
    }
    if (open) response.write(JSON.stringify(event) + '\n');
  };
  const child = spawn(command.file, command.args, { cwd: work, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, 10 * 60 * 1000);
  const onLine = parser(agent, emit, body.model, body.session ?? null);
  let buffer = '';
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1); if (line) onLine(line); }
  });
  child.stderr.on('data', chunk => {
    const text = String(chunk);
    stderr = (stderr + text).slice(-4000);
    for (const line of text.split('\n')) if (line.includes('https://accounts.google.com/')) onLine(line);
  });
  child.stdin.on('error', () => {});
  // Antigravity may ask for a sign-in code on stdin; keep it open for that.
  if (agent === 'antigravity') child.stdin.write(command.stdin); else child.stdin.end(command.stdin);
  child.on('error', () => { if (!sawError) emit({ type: 'error', message: AGENTS[agent].label + ' CLI를 실행하지 못했습니다.' }); });
  child.on('close', code => {
    clearTimeout(timer);
    busy.delete(key);
    waiting.delete(turnId);
    if (buffer.trim()) onLine(buffer.trim());
    if (!sawFinal && !sawError) {
      const hint = /log ?in|auth|sign in|unauthori[sz]ed/i.test(stderr) ? ' 로그인이 필요할 수 있습니다.' : '';
      emit({ type: 'error', message: timedOut   // our own 10-minute stop: say so in words, not as exit code 143
        ? AGENTS[agent].label + '가 10분 안에 답을 끝내지 못해 멈췄습니다. 잠시 뒤 다시 보내거나, 요청을 작게 나누거나, 다른 에이전트로 바꿔 보세요.'
        : AGENTS[agent].label + ' 응답이 끝나지 않았습니다(종료 코드 ' + code + ').' + hint });
    }
    open = false;
    response.end();
  });
  // The app closed the stream (window closed or question cancelled): stop the CLI.
  response.on('close', () => { if (!response.writableFinished) { open = false; child.kill('SIGTERM'); } });
}

function login(response, agent) {
  const file = AGENTS[agent] && which(AGENTS[agent].bin);
  if (!file) return send(response, 404, { error: 'CLI가 설치돼 있지 않습니다.' });
  if (agent === 'antigravity') {
    // agy signs in only in an interactive terminal: open Terminal running agy.
    const script = path.join(work, 'antigravity-login.command');
    fs.writeFileSync(script, '#!/bin/zsh\necho "Antigravity 로그인: 안내에 따라 로그인한 뒤 /quit 또는 Ctrl+C로 닫아 주세요."\nexec ' +
      JSON.stringify(file) + '\n', { mode: 0o700 });
    execFile('/usr/bin/open', ['-a', 'Terminal', script], () => {});
    return send(response, 200, { started: true, terminal: true });
  }
  // Each CLI opens the official sign-in page in the browser itself.
  const child = spawn(file, agent === 'claude' ? ['auth', 'login'] : ['login'],
    { cwd: work, env: childEnv(), stdio: 'ignore', detached: false });
  setTimeout(() => child.kill('SIGTERM'), 5 * 60 * 1000).unref();
  send(response, 200, { started: true });
}

// Analysis Python steps. The analysis server is itself sandboxed and cannot
// apply a second sandbox, so it asks the bridge: no network, no writes outside
// a fresh temp folder, 30 s limit, the app's own Python environment only.
function python(response, body) {
  const interpreter = typeof body?.interpreter === 'string' ? body.interpreter : '';
  if (!(interpreter.endsWith('/forecast_v1/.local/venv/bin/python') || interpreter.endsWith('/analysis-python/bin/python')) || !fs.existsSync(interpreter) ||
      typeof body.runner !== 'string' || body.runner.length > 20000 || typeof body.payload !== 'string' || body.payload.length > 50_000_000)
    return send(response, 400, { error: 'Python 실행 요청 형식 오류' });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'madbi-py-'));
  // No network; writes only in its temp folder; and no reading the user's home
  // except its own Python environment — results go back to the AI model, so
  // analysis code must not be able to pick up other files there.
  const env = path.dirname(path.dirname(fs.realpathSync(interpreter)));
  const venv = path.dirname(path.dirname(interpreter));
  const profile = '(version 1)(allow default)(deny network*)(deny file-write*)' +
    `(allow file-write* (subpath ${JSON.stringify(fs.realpathSync(tmp))}) (literal "/dev/null"))` +
    `(deny file-read-data (subpath ${JSON.stringify(fs.realpathSync(home))}) (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))` +
    `(allow file-read-data (subpath ${JSON.stringify(fs.realpathSync(venv))}) (subpath ${JSON.stringify(env)}) (subpath ${JSON.stringify(fs.realpathSync(tmp))}))`;
  const child = execFile('/usr/bin/sandbox-exec', ['-p', profile, interpreter, '-I', '-B', '-c', body.runner],
    { cwd: tmp, env: { PATH: '/usr/bin:/bin', TMPDIR: tmp + '/', HOME: tmp }, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 80 * 1024 * 1024 },
    (error, stdout, stderr) => {
      fs.rmSync(tmp, { recursive: true, force: true });
      send(response, 200, { ok: !error, killed: Boolean(error?.killed), stdout: String(stdout), stderr: String(stderr).slice(-4000) });
    });
  child.stdin.on('error', () => {});
  child.stdin.end(body.payload);
}

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const server = http.createServer((request, response) => {
  if (!same(request.headers['x-madbi-bridge'] || '', token)) return send(response, 403, { error: 'forbidden' });
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'GET' && url.pathname === '/models/antigravity')
    return antigravityModels().then(list => send(response, 200, { models: list }), () => send(response, 500, { models: [] }));
  if (request.method === 'GET' && url.pathname === '/status')
    return status().then(body => send(response, 200, body), () => send(response, 500, { error: '상태 확인 실패' }));
  if (request.method !== 'POST') return send(response, 404, { error: 'not found' });
  let raw = '';
  request.setEncoding('utf8');
  const cap = url.pathname === '/python' ? 60_000_000 : 400_000;
  request.on('data', chunk => { raw += chunk; if (raw.length > cap) request.destroy(); });
  request.on('end', () => {
    let body;
    try { body = JSON.parse(raw); } catch { return send(response, 400, { error: 'JSON 형식 오류' }); }
    if (url.pathname === '/turn') return turn(request, response, body);
    if (url.pathname === '/login') return login(response, body?.agent);
    if (url.pathname === '/python') return python(response, body);
    if (url.pathname === '/auth-code') {
      const child = waiting.get(body?.turn);
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      if (!child) return send(response, 410, { error: '로그인 대기 시간이 지났습니다. 질문을 다시 보내 주세요.' });
      if (!/^[A-Za-z0-9/_.~-]{10,512}$/.test(code)) return send(response, 400, { error: '인증 코드 형식을 확인해 주세요.' });
      waiting.delete(body.turn);
      child.stdin.write(code + '\n');
      return send(response, 200, { sent: true });
    }
    send(response, 404, { error: 'not found' });
  });
});
server.listen(port, '127.0.0.1', () => { antigravityModels().catch(() => {}); });
server.on('error', error => { process.stderr.write('agent bridge: ' + error.code + '\n'); process.exit(1); });
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
