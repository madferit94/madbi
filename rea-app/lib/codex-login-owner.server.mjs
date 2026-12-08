// One owner per trusted app instance. Intents are server-side object capabilities.
// openSession(signal) supplies one exclusive initialized protocol-only transport.
// The transport owns its stream error listeners through final close, even after
// adapter disposal. close() synchronously disposes that session; do not pool it.
import { randomUUID } from 'node:crypto';
import { createDeviceLogin } from './codex-device-login.server.mjs';

export function createLoginOwner(openSession, {
  lifetimeMs = 5 * 60_000, schedule = setTimeout, unschedule = clearTimeout,
} = {}) {
  const intents = new WeakMap();
  let active;
  let cleanupUnconfirmed = false;

  function finish(record, result) {
    if (active !== record) return;
    active = undefined;
    record.state = Object.freeze({ status: result.status });
    unschedule(record.timer);
    try {
      record.abort.abort();
      record.adapter?.dispose();
      record.transport?.close();
    } catch {
      cleanupUnconfirmed = true;
      record.state = Object.freeze({ status: 'cleanupUnconfirmed' });
    }
    delete record.adapter;
    delete record.transport;
    delete record.abort;
    delete record.timer;
    record.resolve();
    delete record.resolve;
    delete record.starting;
  }

  async function acquire(record, signal) {
    try {
      const transport = await openSession(signal);
      if (active !== record) {
        try {
          transport.close();
        } catch {
          cleanupUnconfirmed = true;
          record.state = Object.freeze({ status: 'cleanupUnconfirmed' });
        }
        return;
      }
      record.transport = transport;
      record.adapter = createDeviceLogin(transport, result => finish(record, result));
      await record.adapter.start();
      if (active === record) record.resolve();
    } catch {
      finish(record, { status: 'unconfirmed' });
    }
  }

  function current(intent) {
    const record = intents.get(intent);
    return record?.adapter?.current() ?? record?.state ?? { status: 'unavailable' };
  }

  return {
    createIntent() {
      const intent = Object.freeze({ attemptId: randomUUID() });
      intents.set(intent, { state: Object.freeze({ status: 'idle' }) });
      return intent;
    },
    current,
    async start(intent) {
      const record = intents.get(intent);
      if (!record) return { status: 'unavailable' };
      if (record.state.status === 'idle') {
        if (cleanupUnconfirmed) return { status: 'cleanupUnconfirmed' };
        if (active) return { status: 'busy' };
        active = record;
        record.state = Object.freeze({ status: 'starting' });
        record.abort = new AbortController();
        record.starting = new Promise(resolve => { record.resolve = resolve; });
        record.timer = schedule(() => finish(record, { status: 'expired' }), lifetimeMs);
        void acquire(record, record.abort.signal);
      }
      if (record.starting) await record.starting;
      return current(intent);
    },
    async cancel(intent) {
      const record = intents.get(intent);
      if (!record || active !== record) return current(intent);
      const state = current(intent);
      if (state.status === 'starting') finish(record, { status: 'cancelledLocally' });
      if (state.status === 'awaitingUser') await record.adapter.cancel(state.loginId);
      return current(intent);
    },
  };
}
