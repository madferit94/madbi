import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { groupRowLimit } from './group-sum.mjs';
import { withPythonSlot } from './python-slots.mjs';
import { csvSnapshotHash, downloadTableResult, workbookExecution } from './table-question.server.mjs';

// Code export for one finished table-question execution. Nothing here runs
// user-written code: the SQL is the statement that execution used, and the
// Python file is a fixed program plus that execution's parameters.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const limit = 1024 * 1024;
const error = (status, code, message) => Response.json({error:message,code},
  {status,headers:{'Cache-Control':'no-store'}});
const oneLine = value => String(value).replace(/[\r\n\u2028\u2029]+/g,' ');
const comment = lines => lines.map(line=>'-- '+oneLine(line)).join('\n');

function sqlText(result) {
  const group = result.kind==='group';
  const head = [
    'MadBI 실행 '+result.executionId+' 이 실제로 실행한 SQL (DuckDB 방언)',
    '질문: '+result.question,
    '원본 '+result.sourceId+' · 입력판 '+result.inputVersion,
    result.filter ? '행 선택 조건(SQL 실행 전 적용): '+result.filter.column+' = '+JSON.stringify(result.filter.value)
      : '행 선택 조건: 없음',
  ];
  if (group) {
    const mean = result.calculation.operation==='mean';
    head.push(
      '매개변수 ?1: 선택된 행의 '+JSON.stringify(result.calculation.groupColumn)+' 값 목록(앞뒤 공백 제거, 빈 그룹 행 제외)',
      '매개변수 ?2: 같은 행의 '+JSON.stringify(result.calculation.valueColumn)+' 값 목록(십진수 문자열'+
        (mean ? ', 빈값은 NULL로 전달해 평균의 분모에서 제외' : ', 빈값 행은 제외')+')',
      mean ? 'SQL 실행 뒤: 그룹 합계를 개수로 나눠 소수 8자리(중간값은 짝수 쪽)로 반올림하고 '+
        (result.sort==='descending' ? '높은 순' : '낮은 순')+'으로 정렬, 값이 없는 그룹은 마지막'
        : 'SQL 실행 뒤: 합계의 끝자리 0을 지워 표시',
      '처음 '+groupRowLimit+'개 그룹까지만 표시' + (result.truncated ? ' (이 실행은 잘렸음)' : ''));
  } else head.push('매개변수 ?1: 선택된 행 전체(각 행은 문자열 목록)');
  head.push('범위: 이 파일은 실행한 문장과 그 앞뒤 단계의 설명입니다. 매개변수를 직접 채워야 하므로 이 파일만으로는 실행되지 않습니다.',
    '같은 결과를 바로 다시 계산하려면 Python 재현 스크립트를 사용하세요(저장한 CSV의 그룹별 합계·평균 실행만 제공).');
  return comment(head)+'\n'+result.sql.trim()+';\n';
}

function runCheck(script, snapshot) {
  const input = Buffer.from(snapshot);
  return withPythonSlot(()=>new Promise(resolve=>{
    let inputError;
    const child = execFile('/Library/Developer/CommandLineTools/usr/bin/python3',
      ['-I','-S','-B','-c',script,'--snapshot'],
      {cwd:'/',env:{},timeout:5000,maxBuffer:4096,encoding:'utf8'},(failure,stdout)=>
        resolve({code:failure?.code ?? (inputError ? 65 : 0),stdout}));
    child.stdin.on('error',failure=>{inputError=failure;});
    child.stdin.end(input);
  }));
}

async function pythonText(result, owner, readAnalysis) {
  if (result.kind!=='group' || !['sum','mean'].includes(result.calculation?.operation) || !owner ||
      result.sourceId!=='csv-'+result.analysisId || result.inputVersion!==result.sourceId)
    return error(422,'python_scope','Python 재현 스크립트는 저장한 CSV의 그룹별 합계·평균 실행에만 제공합니다. SQL 내보내기는 사용할 수 있습니다.');
  const stored = await readAnalysis(result.analysisId);
  if (!stored || stored.source_id!==result.sourceId || typeof stored.csv_snapshot!=='string' ||
      csvSnapshotHash(stored.csv_snapshot)!==owner.snapshotSha256)
    return error(409,'source_changed','이 실행 뒤 저장된 원본이 달라져 같은 결과를 보장할 수 없습니다. 다시 계산해 주세요.');
  if (!sha.test(owner.sourceSha256 ?? '') || stored.csv_source_sha256!==owner.sourceSha256)
    return error(422,'source_digest_missing','원본 확인 정보가 없는 이전 분석입니다. CSV를 새 분석으로 가져온 뒤 실행해 주세요.');
  const csv = Buffer.from(await downloadTableResult(result.executionId).arrayBuffer());
  const spec = {executionId:result.executionId,analysisId:result.analysisId,question:result.question,
    sourceSha256:owner.sourceSha256,operation:result.calculation.operation,sort:result.sort,
    groupColumn:result.calculation.groupColumn,valueColumn:result.calculation.valueColumn,
    filter:result.filter ? {column:result.filter.column,value:result.filter.value} : null,
    limit:groupRowLimit,columns:result.columns,resultSha256:createHash('sha256').update(csv).digest('hex'),
    sql:result.sql};
  // ASCII-only JSON without quotes or backslash-newline hazards inside r'''...'''.
  const literal = JSON.stringify(spec).replace(/['\u007f-\uffff]/g,
    c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const template = await readFile(path.resolve('lib/reproduce-group.py'),'utf8');
  if (template.split('__MADBI_SPEC__').length!==2) return error(503,'export_unavailable','재현 스크립트를 만들 수 없습니다.');
  const script = template.replace('__MADBI_SPEC__',()=>literal);
  if (Buffer.byteLength(script)>limit) return error(422,'python_scope','이 실행은 재현 스크립트로 내보내기에 너무 큽니다.');
  // Offer the file only after this exact text reproduced this execution's CSV.
  const outcome = await runCheck(script,stored.csv_snapshot);
  if (!outcome) return error(503,'busy','다른 Python 작업이 끝난 뒤 다시 시도해 주세요.');
  if (outcome.code!==0 || !outcome.stdout?.startsWith('일치 · 실행 '+result.executionId+' · 결과 SHA-256 '+spec.resultSha256))
    return error(409,'not_reproduced','재현 스크립트의 결과가 이 실행의 결과와 일치하지 않아 내보내지 않았습니다.');
  return {text:script,verified:spec.resultSha256};
}

export function resultCodeHandler(readAnalysis) {
  return async (request, executionId) => {
    const params = new URL(request.url).searchParams;
    const lang = params.get('lang');
    if (params.size!==1 || !['sql','python'].includes(lang) || !uuid.test(executionId ?? ''))
      return error(400,'invalid_selection','실행 하나와 언어(sql 또는 python)를 선택해 주세요.');
    const execution = workbookExecution(executionId);
    if (!execution || typeof execution.result.sql!=='string')
      return error(404,'execution_missing','이 실행을 찾을 수 없습니다. 다시 계산해 주세요.');
    try {
      const made = lang==='sql' ? {text:sqlText(execution.result)}
        : await pythonText(execution.result,execution.owner,readAnalysis);
      if (made instanceof Response) return made;
      const bytes = Buffer.from(made.text);
      return new Response(bytes,{headers:{
        'Content-Type':'text/plain; charset=utf-8',
        'Content-Disposition':`attachment; filename="madbi-${executionId}.${lang==='sql' ? 'sql' : 'py'}"`,
        'Content-Length':String(bytes.length),
        'X-MadBI-Code-SHA256':createHash('sha256').update(bytes).digest('hex'),
        ...(made.verified ? {'X-MadBI-Reproduced-Result-SHA256':made.verified} : {}),
        'Cache-Control':'no-store',
      }});
    } catch {
      return error(503,'export_unavailable','이 Mac에서 코드를 내보낼 수 없습니다.');
    }
  };
}
