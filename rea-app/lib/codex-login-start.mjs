// Server-side entry for the official Codex login flow. The current policy has
// no approved transport. The client cannot select an executable or open the gate.
import { requestAccountConnection } from './account-connection.mjs';
import { attemptCookie, forgetAttempt, lookupAttempt, readAttemptCookie, registerAttempt } from './codex-login-attempts.server.mjs';

const OFFICIAL_DEVICE_URL = 'https://auth.openai.com/codex/device';
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
// Terminal or waiting states of the REA-66 owner that carry no provider detail.
const PLAIN_STATES = new Set(['postLoginCheckRequired', 'failed', 'cancelled', 'cancelledLocally', 'expired',
  'busy', 'unconfirmed', 'cleanupUnconfirmed']);

// An approved server-owned session would retain this adapter for completion
// and cancellation. Production currently supplies no session factory.
export function startOfficialCodexLogin(approvedSession, intent) {
  const policy = requestAccountConnection('codex');
  if (policy.status !== 'approved') return policy;
  if (!approvedSession || !intent) return { status: 'unavailable' };
  return approvedSession.start(intent);
}

// REA-151: the login owner (REA-66 createLoginOwner) for this app instance. Only an
// approved server composition step may install it; nothing in the product does, so
// the route keeps answering with the policy decision.
export function serverLoginOwner() {
  return globalThis.reaCodexLoginOwner ?? null;
}

// One explicit user click: policy first, then a fresh server-side intent on the owner.
export async function beginOfficialCodexLogin(owner = serverLoginOwner(),
  policy = () => requestAccountConnection('codex')) {
  const decision = policy();
  if (decision?.status !== 'approved') return decision;
  if (!owner) return { status: 'unavailable' };
  return owner.start(owner.createIntent());
}

// REA-154: same as above, but the attempt is registered so the browser that started it
// can later ask for its state through an HttpOnly token.
export async function beginTrackedCodexLogin(owner = serverLoginOwner(),
  policy = () => requestAccountConnection('codex')) {
  const decision = policy();
  if (decision?.status !== 'approved') return decision;
  if (!owner) return { status: 'unavailable' };
  const intent = owner.createIntent();
  const token = registerAttempt(owner, intent);
  const started = await owner.start(intent);
  // A refused start (busy, cleanup lock) must not replace the browser's token for the
  // attempt that is still running.
  if (!['starting', 'awaitingUser', 'postLoginCheckRequired'].includes(started?.status)) {
    forgetAttempt(token);
    return started;
  }
  return { decision: started, token };
}

// What the browser may see. Login IDs, intents and internal errors never leave the server.
export function publicLoginState(decision) {
  if (decision?.providerId === 'codex' && decision.status === 'blocked' && nonempty(decision.reason)) {
    return { status: 'blocked', reason: decision.reason };
  }
  if (decision?.status === 'awaitingUser' && decision.verificationUrl === OFFICIAL_DEVICE_URL &&
      nonempty(decision.userCode)) {
    return { status: 'awaitingUser', verificationUrl: OFFICIAL_DEVICE_URL, userCode: decision.userCode };
  }
  if (PLAIN_STATES.has(decision?.status)) return { status: decision.status };
  return null;
}

export function createCodexStartHandler(start = () => beginTrackedCodexLogin()) {
  return async function POST() {
    const headers = { 'Cache-Control': 'no-store' };
    try {
      const outcome = await start();
      const tracked = outcome && Object.hasOwn(outcome, 'decision');
      const state = publicLoginState(tracked ? outcome.decision : outcome);
      if (state && tracked && outcome.token) headers['Set-Cookie'] = attemptCookie(outcome.token);
      if (state) return Response.json(state, { headers });
    } catch {
      // Keep internal errors and any provider details out of the response.
    }
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  };
}

// REA-154: status of the attempt this browser started, as a state name only. The device
// code, verification URL, login ID and token are never part of the answer.
export function attemptStatus(owner, token) {
  const intent = lookupAttempt(token, owner);
  if (!intent) return { status: 'unknown' };
  const status = owner.current(intent)?.status;
  return { status: status === 'awaitingUser' || status === 'starting' || PLAIN_STATES.has(status) ? status : 'unknown' };
}

export function createCodexStatusHandler(getOwner = serverLoginOwner) {
  return async function GET(request) {
    const headers = { 'Cache-Control': 'no-store' };
    try {
      return Response.json(attemptStatus(getOwner(), readAttemptCookie(request?.headers?.get('cookie'))), { headers });
    } catch {
      return Response.json({ status: 'unknown' }, { status: 503, headers });
    }
  };
}
