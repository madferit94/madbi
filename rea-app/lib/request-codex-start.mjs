const OFFICIAL_DEVICE_URL = 'https://auth.openai.com/codex/device';
const PLAIN_STATES = new Set(['postLoginCheckRequired', 'failed', 'cancelled', 'cancelledLocally', 'expired',
  'busy', 'unconfirmed', 'cleanupUnconfirmed']);

// REA-154 reclick: no new start while this screen already holds a live attempt, and a
// late refusal never replaces the guidance the user is following.
const LIVE_STATES = new Set(['pending', 'awaitingUser', 'postLoginCheckRequired']);
export function canRequestCodexStart(status) {
  return !LIVE_STATES.has(status);
}
export function nextCodexRequest(previous, decision) {
  return previous?.status === 'awaitingUser' && decision?.status === 'busy' ? previous : decision;
}

export async function requestCodexStart(send = fetch) {
  try {
    const response = await send('/api/providers/codex/start', {
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    });
    if (response.ok) {
      const decision = await response.json();
      if (decision?.status === 'blocked' && typeof decision.reason === 'string') {
        return { status: 'blocked', reason: decision.reason };
      }
      // REA-151: device-code guidance is accepted only for the official confirmation page.
      if (decision?.status === 'awaitingUser' && decision.verificationUrl === OFFICIAL_DEVICE_URL &&
          typeof decision.userCode === 'string' && decision.userCode.trim()) {
        return { status: 'awaitingUser', verificationUrl: OFFICIAL_DEVICE_URL, userCode: decision.userCode };
      }
      if (PLAIN_STATES.has(decision?.status)) return { status: decision.status };
    }
  } catch {
    // No verified server decision is available.
  }
  return { status: 'unavailable' };
}

// REA-154: ask about the attempt this browser started (HttpOnly cookie sent by the browser).
const STATUS_STATES = new Set([...PLAIN_STATES, 'awaitingUser', 'starting', 'unknown']);
export async function requestCodexStatus(send = fetch) {
  try {
    const response = await send('/api/providers/codex/status', {
      method: 'GET', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    });
    if (response.ok) {
      const { status } = await response.json();
      if (STATUS_STATES.has(status)) return { status };
    }
  } catch {
    // No verified server status.
  }
  // REA-154 terminal-state: a failed check is not the server saying "no such attempt".
  return { status: 'unavailable' };
}

// REA-154 terminal-state: how a status answer changes the start request the screen holds.
// Ended attempts release the connect button and drop the stale device code; an attempt the
// server no longer knows is treated as unconfirmed. Waiting states and failed checks keep
// the current guidance.
const ENDED_STATES = new Set(['failed', 'cancelled', 'cancelledLocally', 'expired', 'unconfirmed', 'cleanupUnconfirmed']);
export function applyAttemptStatus(request, result) {
  if (!['awaitingUser', 'postLoginCheckRequired'].includes(request?.status)) return request;
  if (ENDED_STATES.has(result?.status)) return { status: result.status };
  if (result?.status === 'unknown') return { status: 'unconfirmed' };
  if (result?.status === 'postLoginCheckRequired') return { status: 'postLoginCheckRequired' };
  return request;
}

// Only the most recent check may write its answer; connect and provider changes also retire it.
export function latestOnly() {
  let turn = 0;
  return { begin: () => ++turn, retire: () => { turn++; }, isCurrent: token => token === turn };
}
