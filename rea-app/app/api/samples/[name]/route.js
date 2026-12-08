import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { sampleCsv } from '../../../../lib/samples.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request, {params}) {
  if (!isAllowedLocalRequest('GET', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const csv = sampleCsv((await params).name);
  return csv ? new Response(csv, {headers:{'Content-Type':'text/csv; charset=utf-8','Cache-Control':'no-store'}}) : new Response(null, {status:404});
}
