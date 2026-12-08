import { validPythonExampleKey } from './python-cell-example.mjs';

export async function emptyPythonRequest(request) {
  if (new URL(request.url).search) return false;
  if (!request.body) return true;
  // Next may wrap a browser POST with no payload in an empty readable stream.
  const reader = request.body.getReader();
  try {
    if ((await reader.read()).done) return true;
    await reader.cancel();
  } catch {
    return false;
  }
  return false;
}

export function pythonExampleHandler(readInput, countRows) {
  return async (request,{params}) => {
    if (!await emptyPythonRequest(request)) return new Response(null,{status:400});
    const {id:analysisId,cellId}=await params;
    const key={analysisId,cellId,requestId:request.headers.get('x-madbi-python-request'),
      inputVersion:request.headers.get('x-madbi-python-input'),
      codeVersion:request.headers.get('x-madbi-python-code')};
    if (!validPythonExampleKey(key)) return new Response(null,{status:400});
    try {
      const current=await readInput(analysisId,cellId);
      if (!current || current.analysisId!==analysisId || current.cellId!==cellId)
        return new Response(null,{status:404});
      if (current.inputVersion!==key.inputVersion || current.codeVersion!==key.codeVersion)
        return new Response(null,{status:409});
      const count=await countRows(current.rows);
      if (count===null) return new Response(null,{status:429});
      if (!Number.isSafeInteger(count) || count<0) return new Response(null,{status:500});
      return Response.json({...key,resultKind:'trusted-python-example',row_count:count});
    } catch {
      return new Response(null,{status:500});
    }
  };
}
