import { execFile } from 'node:child_process';
import path from 'node:path';
import { withPythonSlot } from '../../../../lib/python-slots.mjs';

export const runtime = 'nodejs';
const limit = 1024 * 1024;

function reply(body, status) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
}

export async function POST(request) {
  const header = request.headers.get('x-madbi-workbook-filter');
  let edit;
  if (header !== null) {
    try {
      if (!header || header.length > 4096) throw Error();
      edit = JSON.stringify(JSON.parse(decodeURIComponent(header)));
      if (Buffer.byteLength(edit) >= 4095) throw Error();
    } catch {
      return reply({error:'필터 조건을 읽을 수 없습니다.'}, 400);
    }
  }
  const reader = request.body?.getReader();
  if (!reader) return reply({error:'워크북 파일이 비어 있습니다.'}, 400);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return reply({error:'1 MiB 이하의 워크북을 선택해 주세요.'}, 413);
      }
      chunks.push(value);
    }
    const result = await withPythonSlot(() => new Promise((resolve, reject) => {
      const child = execFile('/Library/Developer/CommandLineTools/usr/bin/python3',
        ['-I','-S','-B',path.resolve('lib/open-workbook.py'), ...(edit ? ['--filter'] : [])],
        {cwd:'/', env:{}, timeout:5000, maxBuffer:limit + 1024}, (error, stdout) => {
          if (error?.code === 65 && edit) return resolve(reply({error:'워크북의 차트와 조건 열·값을 확인해 주세요.'}, 422));
          if (error?.code === 65) return resolve(reply({error:'v1 워크북의 형식, 체크섬 또는 계산 결과를 확인할 수 없습니다.'}, 422));
          if (error) return reject(error);
          try { resolve(reply(JSON.parse(stdout), 200)); } catch (cause) { reject(cause); }
        });
      child.stdin.on('error', reject);
      if (edit) child.stdin.write(edit+'\n');
      child.stdin.end(Buffer.concat(chunks));
    }));
    return result ?? reply({error:'계산 중입니다. 잠시 후 다시 열어 주세요.'}, 503);
  } catch {
    return reply({error:'이 Mac에서 워크북을 확인할 수 없습니다.'}, 503);
  }
}
