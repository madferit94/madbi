import {execFile} from 'node:child_process';
import path from 'node:path';
import {withPythonSlot} from '../../../../lib/python-slots.mjs';
import {rememberRevision} from '../../../../lib/workbook-revision.server.mjs';

export const runtime = 'nodejs';
const limit = 1048576;
const fail = (error,status)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});

export async function POST(request) {
  const reader = request.body?.getReader();
  if (!reader) return fail('워크북 파일이 필요합니다.',400);
  try {
    const chunks=[];
    let size=0;
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>limit+131072) {
        await reader.cancel();
        return fail('편집본 크기 한도를 초과했습니다.',413);
      }
      chunks.push(value);
    }
    const bytes=await withPythonSlot(()=>new Promise((resolve,reject)=>{
      const child=execFile('/Library/Developer/CommandLineTools/usr/bin/python3',
        ['-I','-S','-B',path.resolve('lib/revise-workbook.py')],{cwd:'/',env:{},timeout:5000,maxBuffer:limit,encoding:'buffer'},
        (error,stdout)=>error ? reject(error) : resolve(stdout));
      child.stdin.on('error',reject);
      child.stdin.end(Buffer.concat(chunks));
    }));
    if (!bytes) return fail('계산 중입니다. 잠시 후 다시 준비해 주세요.',503);
    return Response.json({id:rememberRevision(bytes)},{headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    if (error.code===65) return fail('워크북 원본과 현재 적용된 조건·결과를 확인할 수 없습니다.',422);
    return fail('편집본을 준비할 수 없습니다.',503);
  }
}
