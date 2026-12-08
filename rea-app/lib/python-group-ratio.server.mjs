import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { groupRowLimit } from './group-sum.mjs';
import { emptyPythonRequest } from './python-cell-example.server.mjs';
import { withPythonSlot } from './python-slots.mjs';

export const ratioExpression = '100 * numerator / denominator';
const ratioVersion = createHash('sha256').update(ratioExpression).digest('hex');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const version = /^[a-f0-9]{64}$/;
const decimal = /^-?\d{1,28}(?:\.\d{1,10})?$/;
const results = globalThis[Symbol.for('rea.python-group-ratio.source.v1')] ??= new Map();
const keyOf = (analysisId,cellId) => JSON.stringify([analysisId,cellId]);

// Only the server's successful, two-metric SQL execution path may call this.
export function publishPythonRatioInput({analysisId,cellId,sourceId,inputVersion,codeVersion,executionId,rows,truncated}) {
  if (![analysisId,cellId,executionId].every(x=>typeof x==='string' && uuid.test(x)) ||
      sourceId!=='csv-'+analysisId || sourceId!==inputVersion || !version.test(codeVersion ?? '') ||
      truncated!==false || !Array.isArray(rows) || rows.length>groupRowLimit ||
      !rows.every(row=>Array.isArray(row) && row.length===3 && typeof row[0]==='string' &&
        row[0].length<=4096 && row.slice(1).every(x=>x===null || (typeof x==='string' && decimal.test(x)))) ||
      new Set(rows.map(row=>row[0])).size!==rows.length) return false;
  const key=keyOf(analysisId,cellId);
  results.delete(key);
  results.set(key,{sourceId,inputVersion,codeVersion,executionId,rows:rows.map(row=>row.slice())});
  if (results.size>128) results.delete(results.keys().next().value);
  return true;
}

export function retirePythonRatioInput(analysisId,cellId) {
  results.delete(keyOf(analysisId,cellId));
}

const program = `
import json, sys
from decimal import Decimal, ROUND_HALF_UP, localcontext

rows = json.load(sys.stdin.buffer)
with localcontext() as ctx:
    ctx.prec = 110
    values = []
    for numerator, denominator in rows:
        if numerator is None or denominator is None or not Decimal(denominator):
            values.append(None)
            continue
        percentage = (100 * Decimal(numerator) / Decimal(denominator)).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)
        values.append('0.0' if not percentage else format(percentage, 'f'))
print(json.dumps(values))
`;
function runRatio(rows) {
  return withPythonSlot(()=>new Promise((resolve,reject)=>{
    let inputError;
    const child=execFile('/Library/Developer/CommandLineTools/usr/bin/python3',
      ['-I','-S','-B','-c',program],{cwd:'/',env:{},shell:false,timeout:5000,maxBuffer:8192},(error,stdout)=>{
        if (error || inputError) return reject(error || inputError);
        try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
      });
    child.stdin.on('error',error=>{inputError=error;});
    child.stdin.end(JSON.stringify(rows.map(row=>row.slice(1))));
  }));
}

export async function readPythonRatioVersions(db,analysisId,cellId,sqlCellId) {
  const reply=await db.runAndReadAll(`SELECT a.source_id, sha256(p.content) AS python_version,
      sha256(s.content) AS sql_version
    FROM analyses a JOIN text_cells p ON p.analysis_id=a.id JOIN text_cells s ON s.analysis_id=a.id
    WHERE a.id=try_cast(? AS UUID) AND p.id=try_cast(? AS UUID) AND p.kind='python'
      AND s.id=try_cast(? AS UUID) AND s.kind='sql' AND a.source_id='csv-' || a.id::VARCHAR`,
    [analysisId,cellId,sqlCellId]);
  return reply.getRowObjects()[0];
}

export function pythonGroupRatioHandler(readVersions) {
  return async (request,{params})=>{
    const {id:analysisId,cellId}=await params;
    const sqlCellId=request.headers.get('x-madbi-sql-cell');
    const sqlExecutionId=request.headers.get('x-madbi-sql-execution');
    const requestId=request.headers.get('x-madbi-python-request');
    const inputVersion=request.headers.get('x-madbi-python-input');
    const codeVersion=request.headers.get('x-madbi-python-code');
    if (![analysisId,cellId,sqlCellId,sqlExecutionId,requestId].every(x=>typeof x==='string' && uuid.test(x)) ||
        sqlCellId===cellId || inputVersion!=='csv-'+analysisId || codeVersion!==ratioVersion ||
        !await emptyPythonRequest(request)) return new Response(null,{status:400});
    const key=keyOf(analysisId,sqlCellId);
    const run=results.get(key);
    if (!run || run.executionId!==sqlExecutionId || run.inputVersion!==inputVersion)
      return new Response(null,{status:409});
    async function stillCurrent() {
      const current=await readVersions(analysisId,cellId,sqlCellId);
      return current?.source_id===run.sourceId && current.sql_version===run.codeVersion &&
        current.python_version===codeVersion && results.get(key)===run;
    }
    try {
      if (!await stillCurrent()) return new Response(null,{status:409});
      const percentages=await runRatio(run.rows);
      if (percentages===null) return new Response(null,{status:429});
      if (!Array.isArray(percentages) || percentages.length!==run.rows.length ||
          !percentages.every(value=>value===null || (typeof value==='string' && /^-?\d+\.\d$/.test(value))))
        return new Response(null,{status:500});
      if (!await stillCurrent() || request.signal.aborted) return new Response(null,{status:409});
      return Response.json({requestId,analysisId,cellId,sourceId:run.sourceId,inputVersion,codeVersion,
        sqlCellId,sqlExecutionId,sqlCodeVersion:run.codeVersion,executionId:randomUUID(),
        resultKind:'trusted-python-group-ratio',unit:'%',rows:run.rows.map(([group],i)=>[group,percentages[i]])},
        {headers:{'Cache-Control':'no-store'}});
    } catch {
      return new Response(null,{status:500});
    }
  };
}
