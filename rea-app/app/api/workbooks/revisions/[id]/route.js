import {downloadRevision} from '../../../../../lib/workbook-revision.server.mjs';
export const dynamic = 'force-dynamic';
export async function GET(_request,{params}) {
  return downloadRevision((await params).id);
}
