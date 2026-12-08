// Publish only these fixed codes. Upstream errors, URLs, paths and frames are
// never included in the browser payload.
const steps = new Set(['native_connect','native_scope','native_binary','native_spawn',
  'cleanup','initialize','account_read','login_start','login_url']);
const causes = new Set(['timeout','closed','rejected','mismatch','protocol_error','unexpected_notice','exited_before_output']);
const issued = new WeakMap();
const cleanupUnconfirmed = new WeakSet();

export function codexLoginFailure(step,cause) {
  const error=Error('codex_login_unconfirmed');
  if (steps.has(step) && causes.has(cause)) issued.set(error,Object.freeze({step,cause}));
  return error;
}

export function codexLoginFailureStage(error) {
  return issued.get(error);
}

export function markLoginCleanupUnconfirmed(error) {
  cleanupUnconfirmed.add(error);
  return error;
}

export function isLoginCleanupUnconfirmed(error) {
  return cleanupUnconfirmed.has(error);
}
