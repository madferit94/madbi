import { existingConnection } from '../../../../../../../lib/analyses';
import { readSavedCsvSql } from '../../../../../../../lib/fixed-example-result.server.mjs';
import { runSavedCsvResult } from '../../../../../../../lib/saved-csv-result-order.server.mjs';

export async function POST(request, {params}) {
  const {id, cellId} = await params;
  return runSavedCsvResult(request, id, cellId, async (analysis, cell) =>
    readSavedCsvSql(await existingConnection(), analysis, cell));
}
