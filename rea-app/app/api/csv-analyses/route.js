import { registerCsvAnalysis } from '../../../lib/csv-import.server.mjs';

export function POST(request) {
  return registerCsvAnalysis(request.headers.get('x-analysis-id'), request.headers, request.body);
}
