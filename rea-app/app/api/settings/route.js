import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
import { readSettings, saveSettings, settingsInfo, clearCsvCache, emptyTrash } from '../../../lib/settings.server.mjs';
import { runningIds } from '../../../lib/analysis-jobs.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const ok = (request, method) => isAllowedLocalRequest(method, request.headers.get('host'), request.headers.get('origin'));
// ?info=1 adds storage facts (sizes are measured on request).
export async function GET(request) {
  if (!ok(request, 'GET')) return new Response(null, {status:403});
  if (new URL(request.url).searchParams.has('wikiIndex')) {
    const {wikiIndexInfo} = await import('../../../lib/wiki.server.mjs');
    return Response.json(wikiIndexInfo(), {headers:{'Cache-Control':'no-store'}});
  }
  const settings = await readSettings();
  const info = new URL(request.url).searchParams.get('info') ? await settingsInfo() : undefined;
  return Response.json({settings, info}, {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(request) {
  if (!ok(request, 'PUT')) return new Response(null, {status:403});
  return Response.json({settings: await saveSettings(await request.json().catch(()=>null))});
}
// Maintenance: {action:'clear-cache'} removes rebuildable speed caches; {action:'empty-trash'} removes deleted cells for good.
export async function POST(request) {
  if (!ok(request, 'POST')) return new Response(null, {status:403});
  const body = await request.json().catch(()=>null);
  if (body?.action === 'clear-cache') {
    if (runningIds().length) return Response.json({error:'분석이 실행 중입니다. 끝난 뒤 다시 시도해 주세요.'}, {status:409});
    return Response.json({removed: await clearCsvCache(), info: await settingsInfo()});
  }
  if (body?.action === 'empty-trash') return Response.json({removed: await emptyTrash(), info: await settingsInfo()});
  return Response.json({error:'알 수 없는 작업입니다.'}, {status:400});
}
