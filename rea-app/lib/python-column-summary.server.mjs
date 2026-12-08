import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { emptyPythonRequest } from './python-cell-example.server.mjs';
import { validPythonExampleKey } from './python-cell-example.mjs';
import { readFixedExampleInput } from './fixed-example-result.server.mjs';
import { readColumnUnits } from './source-column-units.server.mjs';
import { pythonSummaryVersion, pythonSumOnlyVersion, validPythonSummary, validPythonColumnUnit } from './python-column-summary.mjs';
import { withPythonSlot } from './python-slots.mjs';

const decimal = /^[+-]?\d{1,48}(?:\.\d{1,48})?$/;
const interpreter = '/Library/Developer/CommandLineTools/usr/bin/python3';
const program = `
import json, sys
from decimal import Decimal, localcontext

values, include_count = json.load(sys.stdin.buffer)
with localcontext() as ctx:
    # 48 integer and 48 fractional digits, plus carry from up to 5,000 rows.
    ctx.prec = 104
    total = sum(map(Decimal, values), Decimal(0))
text = format(total, "f")
if "." in text:
    text = text.rstrip("0").rstrip(".")
result = {"sum": (text if total else "0") if values else None}
if include_count:
    result["count"] = len(values)
print(json.dumps(result))
`;

function summarize(values, includeCount) {
  return withPythonSlot(() => new Promise((resolve, reject) => {
    let inputError;
    const child = execFile(interpreter, ['-I', '-S', '-B', '-c', program], {
      cwd: '/', env: {}, shell: false, timeout: 5000, maxBuffer: 1024,
    }, (error, stdout) => {
      if (error || inputError) return reject(error || inputError);
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.on('error', error => { inputError = error; });
    child.stdin.end(JSON.stringify([values, includeCount]));
  }));
}

export async function readPythonSummaryInput(db, analysisId, cellId) {
  const input = await readFixedExampleInput(db, analysisId, cellId, 'python');
  if (!input) return null;
  const columnUnits = await readColumnUnits(db, input.inputVersion, input.inputVersion);
  return {...input, columnUnits};
}

function selectedUnit(input, columnIndex) {
  const records = (input.columnUnits ?? []).filter(row =>
    row.source_id === input.inputVersion && row.input_version === input.inputVersion &&
    row.value_column_index === columnIndex);
  if (records.length !== 1) return null;
  const {unit} = records[0];
  return validPythonColumnUnit(unit) ? unit : null;
}

export function pythonSummaryHandler(readInput, operation = 'summary') {
  if (operation !== 'summary' && operation !== 'sum') throw new TypeError('Unknown fixed Python operation');
  const includeCount = operation === 'summary';
  const codeVersion = includeCount ? pythonSummaryVersion : pythonSumOnlyVersion;
  return async (request, { params }) => {
    if (!await emptyPythonRequest(request)) return new Response(null, { status: 400 });
    const { id: analysisId, cellId } = await params;
    const column = request.headers.get('x-madbi-python-column') ?? '';
    const key = { analysisId, cellId, columnIndex: Number(column),
      requestId: request.headers.get('x-madbi-python-request'),
      inputVersion: request.headers.get('x-madbi-python-input'),
      codeVersion: request.headers.get('x-madbi-python-code') };
    if (!/^(0|[1-9]\d?)$/.test(column) || !validPythonExampleKey(key, codeVersion))
      return new Response(null, { status: 400 });
    try {
      const current = await readInput(analysisId, cellId);
      if (!current || current.analysisId !== analysisId || current.cellId !== cellId)
        return new Response(null, { status: 404 });
      if (current.inputVersion !== key.inputVersion || current.codeVersion !== key.codeVersion)
        return new Response(null, { status: 409 });
      const columnName = current.columns?.[key.columnIndex];
      if (typeof columnName !== 'string') return new Response(null, { status: 400 });
      const values = [];
      for (const row of current.rows) {
        const raw = row[key.columnIndex];
        if (typeof raw !== 'string') return new Response(null, { status: 422 });
        const value = raw.trim();
        if (!value) continue;
        if (!decimal.test(value)) return new Response(null, { status: 422 });
        values.push(value);
      }
      const result = await summarize(values, includeCount);
      if (result === null) return new Response(null, { status: 429 });
      if (!validPythonSummary(result, codeVersion)) return new Response(null, { status: 500 });
      return Response.json({ ...key, executionId: randomUUID(), sourceId: current.inputVersion,
        resultKind: 'trusted-python-column-summary', columnName, unit: selectedUnit(current, key.columnIndex),
        sum: result.sum, ...(includeCount ? {count: result.count} : {}) });
    } catch {
      return new Response(null, { status: 500 });
    }
  };
}
