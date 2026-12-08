import { isAllowedLocalRequest } from '../../../../../../lib/local-api-host.mjs';
import { cellExport, notebookExport, notebookIpynbExport, readDashboardHtml } from '../../../../../../lib/analysis-export.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {id, name} = await params;
  const cell = /^cell-([a-f0-9-]{36})\.(sql|py|csv)$/.exec(name);
  // ?raw=1 (CSV only): the exact values for loading back into MadBI, without the spreadsheet formula guard.
  const raw = cell?.[2] === 'csv' && new URL(request.url).searchParams.get('raw') === '1';
  const out = name === 'notebook.py' ? await notebookExport(id) : name === 'notebook.ipynb' ? await notebookIpynbExport(id) : cell ? await cellExport(id, cell[1], cell[2], { raw }) : await readDashboardHtml(id, name);
  const text = typeof out === 'object' && out !== null ? out.text : out;
  if (!text) return new Response('찾을 수 없습니다.', {status:404});
  return new Response(text, {headers:{'Content-Type': (name.endsWith('.html') ? 'text/html' : name.endsWith('.csv') ? 'text/csv' : name.endsWith('.ipynb') ? 'application/x-ipynb+json' : 'text/plain') + '; charset=utf-8',
    'Content-Disposition':`attachment; filename="madbi-${name}"`, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':'sandbox; default-src \'none\'; style-src \'unsafe-inline\'; img-src data:',
    ...(out?.truncated ? {'X-MadBI-Truncated':'1'} : {})}});
}
