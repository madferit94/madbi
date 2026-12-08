import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Panel widths and the hidden-list choice, kept on this Mac (the window keeps nothing between launches).
const file = () => path.resolve('.data/layout.json');
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  try { return Response.json(JSON.parse(await readFile(file(), 'utf8'))); } catch { return Response.json({}); }
}
export async function PUT(request) {
  if (!isAllowedLocalRequest('PUT', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null) ?? {};
  const out = {};
  for (const [key, [min, max]] of Object.entries({rail:[170,440], dock:[280,760]}))
    if (Number.isFinite(body[key])) out[key] = Math.round(Math.min(max, Math.max(min, body[key])));
  if (body.railHidden === true) out.railHidden = true;
  await mkdir(path.dirname(file()), {recursive:true});
  await writeFile(file() + '.tmp', JSON.stringify(out), {mode:0o600});
  await rename(file() + '.tmp', file());
  return Response.json(out);
}
