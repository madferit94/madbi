import { isAbsolute } from 'node:path';
import { localForecastOwnerSource } from './local-forecast-owner-source.server.mjs';

// Only trusted server startup may install local, read-only owner lookups.
// No HTTP registration or client-supplied engine path.
const ownersKey = Symbol.for('rea.explicit-forecast.owners.v1');
export function configureLocalForecastOwners({readDispatch, readReply, engineRoot}) {
  if (typeof readDispatch !== 'function' || typeof readReply !== 'function' ||
      typeof engineRoot !== 'string' || !isAbsolute(engineRoot)) throw new TypeError('Invalid local forecast owner configuration');
  if (globalThis[ownersKey]) throw new Error('Local forecast owners already configured');
  globalThis[ownersKey] = Object.freeze({readDispatch, readReply, engineRoot});
}

export function configuredLocalForecastOwners() {
  return globalThis[ownersKey];
}

// A trusted Node launcher may publish capabilities before Next starts this worker.
export function registerStartupOwners() {
  const source = localForecastOwnerSource ?? process[Symbol.for('rea.forecast.startup-owners.v1')];
  if (source == null) return;
  const existing = configuredLocalForecastOwners();
  if (existing && existing.readDispatch === source.readDispatch &&
      existing.readReply === source.readReply && existing.engineRoot === source.engineRoot) return;
  configureLocalForecastOwners(source);
}
