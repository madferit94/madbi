// Server side of the agent panel: forwards to the bridge the Mac app started.
// The token never reaches the browser.
const base = () => {
  const port = Number(process.env.MADBI_BRIDGE_PORT);
  return Number.isInteger(port) && port > 1023 && port < 65536 && (process.env.MADBI_BRIDGE_TOKEN ?? '').length >= 32
    ? 'http://127.0.0.1:' + port : null;
};
export const bridgeMissing = () => Response.json({error:'에이전트 연결 통로가 없습니다. MadBI 앱을 다시 열어 주세요.', code:'bridge_missing'},
  {status:503, headers:{'Cache-Control':'no-store'}});
export async function callBridge(pathname, init = {}) {
  const url = base();
  if (!url) return null;
  return fetch(url + pathname, {...init, headers:{...init.headers, 'x-madbi-bridge': process.env.MADBI_BRIDGE_TOKEN}, cache:'no-store'});
}
