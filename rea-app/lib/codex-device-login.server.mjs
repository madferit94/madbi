// One explicit login attempt on an exclusively owned, initialized app-server
// stdio session. The caller owns process startup, policy and stream lifetime.
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const guideUrl = 'https://auth.openai.com/codex/device';
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

export function createDeviceLogin({ input, output }, onFinish = () => {}) {
  let state = Object.freeze({ status: 'idle' });
  let loginId;
  let pending;
  let closed = false;
  const lines = createInterface({ input, crlfDelay: Infinity });

  function update(status, fields = {}) {
    state = Object.freeze({ status, ...fields });
    return state;
  }
  function settle() {
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(state);
      pending = undefined;
    }
  }
  function finish(status) {
    if (closed) return;
    closed = true;
    update(status);
    loginId = undefined;
    settle();
    lines.off('line', receive);
    lines.off('close', disconnected);
    lines.off('error', disconnected);
    output.off('error', disconnected);
    output.off('close', disconnected);
    lines.close();
    onFinish(state);
  }
  function disconnected() {
    finish('unconfirmed');
  }
  function receive(line) {
    let frame;
    try { frame = JSON.parse(line); } catch { return disconnected(); }
    if (!frame || typeof frame !== 'object') return disconnected();
    if (frame.method === 'account/login/completed' && !Object.hasOwn(frame, 'id')) {
      const event = frame.params;
      if (!loginId || event?.loginId !== loginId) return;
      if (event.success === true && event.error === null) return finish('postLoginCheckRequired');
      return finish(event.success === false ? 'failed' : 'unconfirmed');
    }
    if (!pending || frame.id !== pending.id || frame.method) return;
    if (frame.error) return disconnected();
    const result = frame.result;
    if (state.status === 'cancelling') {
      return finish(result?.status === 'canceled' ? 'cancelled' : 'unconfirmed');
    }
    if (result?.type !== 'chatgptDeviceCode' || !nonempty(result.loginId) ||
        result.verificationUrl !== guideUrl || !nonempty(result.userCode)) return disconnected();
    loginId = result.loginId;
    update('awaitingUser', { loginId, verificationUrl: guideUrl, userCode: result.userCode });
    settle();
  }
  function send(method, params) {
    const id = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(disconnected, 10000);
      pending = { id, resolve, timer };
      try {
        output.write(JSON.stringify({ id, method, params }) + '\n', error => {
          if (error && pending?.id === id) disconnected();
        });
      } catch { disconnected(); }
    });
  }

  lines.on('line', receive);
  lines.once('close', disconnected);
  lines.once('error', disconnected);
  output.once('error', disconnected);
  output.once('close', disconnected);
  return {
    current: () => state,
    dispose: disconnected,
    start() {
      if (state.status !== 'idle') return Promise.resolve(state);
      update('starting');
      return send('account/login/start', { type: 'chatgptDeviceCode' });
    },
    cancel(id) {
      if (state.status !== 'awaitingUser' || id !== loginId) return Promise.resolve(state);
      update('cancelling');
      return send('account/login/cancel', { loginId });
    },
  };
}
