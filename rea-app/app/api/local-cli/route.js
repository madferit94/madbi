import { checkLocalCandidates } from '../../../lib/local-cli.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const url = new URL(request.url);
  if (url.search) return new Response(null, { status: 400 });
  return Response.json(await checkLocalCandidates(), { headers: { 'Cache-Control': 'no-store' } });
}
