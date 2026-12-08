import {downloadTableResult} from '../../../../lib/table-question.server.mjs';

export async function GET(request,{params}) {
  return downloadTableResult((await params).executionId);
}
