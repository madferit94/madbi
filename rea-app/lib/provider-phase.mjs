// Pure phase judgment for a future official device-code login.
// Inputs are already-inspected status enums only. This module never touches
// files, home directories, the network, or any CLI, and nothing calls it yet:
// requestAccountConnection() in account-connection.mjs stays the only entry and
// keeps returning `blocked`.
//
// Fixes the ordering defect where the first child demanded post-login auth
// files before any login had happened: the pre-login check only judges the
// pre-login layout, and the post-login check is accepted solely after a success
// notification for the same loginId.

// Entry gate as decided by the existing policy. Only 'open' may proceed.
export const ENTRY_GATE = Object.freeze({ OPEN: 'open', BLOCKED: 'blocked' });

// Pre-login layout of the dedicated home, judged elsewhere. Allowed structure is
// unchanged: an empty home or only the permitted tmp/log entries.
export const PRE_LOGIN_LAYOUT = Object.freeze({
  EMPTY: 'empty',
  TMP_LOG_ONLY: 'tmpLogOnly',
  OUTSIDE_ALLOWED: 'outsideAllowed', // e.g. installation_id, skills/.system
  AUTH_PRESENT: 'authPresent', // existing auth file is never evidence of login
  UNVERIFIED: 'unverified', // identity/ownership/permission not confirmed
});
const ALLOWED_PRE_LOGIN = new Set([PRE_LOGIN_LAYOUT.EMPTY, PRE_LOGIN_LAYOUT.TMP_LOG_ONLY]);

export const LOGIN_OUTCOME = Object.freeze({
  SUCCESS: 'success',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  FAILED: 'failed',
});

// Post-login inspection result, judged elsewhere.
export const POST_LOGIN_CHECK = Object.freeze({
  PASS: 'pass',
  MISSING_AUTH: 'missingAuth',
  UNEXPECTED_RESIDUE: 'unexpectedResidue',
  UNVERIFIED: 'unverified',
});

export const PHASE = Object.freeze({
  IDLE: 'idle',
  BLOCKED: 'blocked',
  HELD: 'held',
  PRE_LOGIN_READY: 'preLoginReady',
  AWAITING_USER: 'awaitingUser',
  VERIFYING_POST_LOGIN: 'verifyingPostLogin',
  CONNECTED: 'connected',
  NOT_CONNECTED: 'notConnected',
});
const TERMINAL = new Set([PHASE.BLOCKED, PHASE.HELD, PHASE.CONNECTED, PHASE.NOT_CONNECTED]);

const make = (phase, extra = {}) => Object.freeze({ phase, ...extra });

export function initialPhase() {
  return make(PHASE.IDLE);
}

export function isTerminal(state) {
  return TERMINAL.has(state?.phase);
}

// Returns the next state. Events that do not apply to the current phase,
// including stale loginIds, return the same state object unchanged.
export function transition(state, event) {
  if (!state || !event || isTerminal(state)) return state;
  const { phase } = state;

  switch (event.type) {
    case 'start': {
      if (phase !== PHASE.IDLE) return state;
      if (event.gate !== ENTRY_GATE.OPEN) return make(PHASE.BLOCKED, { reason: 'entryGate' });
      if (!ALLOWED_PRE_LOGIN.has(event.preLoginLayout)) {
        return make(PHASE.HELD, { reason: 'preLoginLayout', detail: String(event.preLoginLayout) });
      }
      // Deliberately no post-login (auth file) requirement here.
      return make(PHASE.PRE_LOGIN_READY);
    }
    case 'loginStarted': {
      if (phase !== PHASE.PRE_LOGIN_READY) return state;
      if (typeof event.loginId !== 'string' || event.loginId === '') return state;
      return make(PHASE.AWAITING_USER, { loginId: event.loginId });
    }
    case 'loginCompleted': {
      if (phase !== PHASE.AWAITING_USER || event.loginId !== state.loginId) return state;
      if (event.outcome === LOGIN_OUTCOME.SUCCESS) {
        return make(PHASE.VERIFYING_POST_LOGIN, { loginId: state.loginId });
      }
      const reason = Object.values(LOGIN_OUTCOME).includes(event.outcome) ? event.outcome : LOGIN_OUTCOME.FAILED;
      return make(PHASE.NOT_CONNECTED, { reason });
    }
    case 'userCancel': {
      if (phase !== PHASE.PRE_LOGIN_READY && phase !== PHASE.AWAITING_USER) return state;
      return make(PHASE.NOT_CONNECTED, { reason: LOGIN_OUTCOME.CANCELLED });
    }
    case 'postLoginChecked': {
      if (phase !== PHASE.VERIFYING_POST_LOGIN || event.loginId !== state.loginId) return state;
      if (event.result === POST_LOGIN_CHECK.PASS) return make(PHASE.CONNECTED, { loginId: state.loginId });
      return make(PHASE.HELD, { reason: 'postLoginCheck', detail: String(event.result) });
    }
    default:
      return state;
  }
}
