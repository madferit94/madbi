import { readCellResult } from '../../../../../../../lib/collaboration-result.server.mjs';

export async function GET(request, {params}) {
  const {id:analysisId, cellId} = await params;
  const query = new URL(request.url).searchParams;
  const result = await readCellResult({analysisId, cellId, inputVersion:query.get('inputVersion'),
    codeVersion:query.get('codeVersion'), requestId:query.get('requestId')});
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
}
