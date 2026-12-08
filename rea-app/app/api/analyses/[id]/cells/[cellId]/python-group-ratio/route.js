import { existingConnection } from '../../../../../../../lib/analyses.js';
import { pythonGroupRatioHandler, readPythonRatioVersions } from '../../../../../../../lib/python-group-ratio.server.mjs';

export const POST = pythonGroupRatioHandler(async (analysisId,cellId,sqlCellId)=>
  readPythonRatioVersions(await existingConnection(),analysisId,cellId,sqlCellId));
