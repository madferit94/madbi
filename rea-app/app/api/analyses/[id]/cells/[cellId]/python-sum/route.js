import { existingConnection } from '../../../../../../../lib/analyses';
import { pythonSummaryHandler, readPythonSummaryInput } from '../../../../../../../lib/python-column-summary.server.mjs';

export const POST = pythonSummaryHandler(
  async (analysisId, cellId) => readPythonSummaryInput(await existingConnection(), analysisId, cellId),
  'sum',
);
