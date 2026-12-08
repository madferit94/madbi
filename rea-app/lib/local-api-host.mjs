// The dev server listens on IPv4 loopback, port 4455.
const allowedHosts = new Set(['127.0.0.1:4455', 'localhost:4455']);

export function isAllowedLocalApiHost(host) {
  return typeof host === 'string' && allowedHosts.has(host.toLowerCase());
}

export function isAllowedLocalRequest(method, host, origin) {
  if (!isAllowedLocalApiHost(host)) return false;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  return origin === 'http://' + host.toLowerCase();
}
