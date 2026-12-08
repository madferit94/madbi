// REA-154: server-side record of the login attempt a browser started. The browser
// holds only an opaque random token in an HttpOnly cookie; the intent, login ID and
// device code stay on the server. A token answers only for the owner that issued it.
import { randomBytes } from 'node:crypto';

export const ATTEMPT_COOKIE = 'rea_codex_attempt';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function registry() {
  globalThis.reaCodexLoginAttempts ??= new Map();
  return globalThis.reaCodexLoginAttempts;
}

export function registerAttempt(owner, intent) {
  const token = randomBytes(32).toString('base64url');
  registry().set(token, { owner, intent });
  return token;
}

// REA-154 reclick: a token whose start did not become the active attempt is dropped.
export function forgetAttempt(token) {
  registry().delete(token);
}

export function lookupAttempt(token, owner) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || !owner) return null;
  const entry = registry().get(token);
  return entry && entry.owner === owner ? entry.intent : null;
}

export function attemptCookie(token) {
  return `${ATTEMPT_COOKIE}=${token}; Path=/api/providers/codex; HttpOnly; SameSite=Strict; Max-Age=600`;
}

export function readAttemptCookie(header) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === ATTEMPT_COOKIE) return value.join('=');
  }
  return null;
}
