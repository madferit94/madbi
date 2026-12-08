import { rememberQuestionResult } from '../../../../../../../lib/result-intent.server.mjs';
import { existingConnection } from '../../../../../../../lib/analyses';
import { pythonSummaryHandler, readPythonSummaryInput } from '../../../../../../../lib/python-column-summary.server.mjs';

const summarize = pythonSummaryHandler(
  async (analysisId, cellId) => readPythonSummaryInput(await existingConnection(), analysisId, cellId),
);

export async function POST(request, context) {
  const response = await summarize(request, context);
  if (response.ok) rememberQuestionResult('python', await response.clone().json());
  return response;
}
