import { existingConnection } from '../../../../../lib/analyses.js';
import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { resultCodeHandler } from '../../../../../lib/result-code.server.mjs';
import { readWorkbookAnalysis } from '../../../../../lib/workbook-export.server.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const download=resultCodeHandler(async id=>{
  try { return await readWorkbookAnalysis(await existingConnection(),id); }
  catch (failure) {
    if (failure.code==='ENOENT') return null;
    throw failure;
  }
});
export async function GET(request,{params}) {
  if (!isAllowedLocalRequest('GET',request.headers.get('host'),request.headers.get('origin')))
    return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
  return download(request,(await params).executionId);
}
