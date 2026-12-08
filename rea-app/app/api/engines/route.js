import { existsSync } from 'node:fs';
import path from 'node:path';
import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Whether the local engines are installed (files present; nothing is run).
export async function GET(request) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const root = process.env.MADBI_ENGINE_ROOT || path.resolve('../../mad-bi');
  const timestral = existsSync(path.join(root, 'forecast_v1/.local/venv/bin/python')) && existsSync(path.join(root, 'forecast_engine_dispatch_v1/dispatch.py'));
  const python = process.env.MADBI_ANALYSIS_PYTHON || path.resolve('../analysis-python/bin/python');
  return Response.json({ timestral, analysisPython: existsSync(python) }, {headers:{'Cache-Control':'no-store'}});
}
