import { existingConnection } from '../../../../../../../lib/analyses';
import { readFixedExampleInput } from '../../../../../../../lib/fixed-example-result.server.mjs';
import { pythonRowCount } from '../../../../../../../lib/python-row-count';
import { pythonExampleHandler } from '../../../../../../../lib/python-cell-example.server.mjs';

export const POST = pythonExampleHandler(
  async (analysisId,cellId) => readFixedExampleInput(await existingConnection(),analysisId,cellId,'python'),
  pythonRowCount,
);
