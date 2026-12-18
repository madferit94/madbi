import { mkdir, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import path from 'node:path';
import { isAllowedLocalRequest } from '../../../lib/local-api-host.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// One chart as a picture, put straight into the user's Downloads folder (the app's save dialog only takes its own file kinds).
const MAX = 12 * 1024 * 1024, MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export async function POST(request) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  if (Number(request.headers.get('content-length')) > MAX) return Response.json({error:'그림이 너무 큽니다.'}, {status:413});
  const png = Buffer.from(await request.arrayBuffer());
  if (png.length > MAX || !png.subarray(0, 8).equals(MAGIC)) return Response.json({error:'차트 그림이 아닙니다.'}, {status:400});
  let title = ''; try { title = decodeURIComponent(request.headers.get('x-chart-title') ?? ''); } catch {}
  const base = title.normalize('NFC').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60).trim() || 'MadBI 차트';
  const dir = path.join(userInfo().homedir, 'Downloads');
  try {
    await mkdir(dir, {recursive:true});
    for (let n = 1; n < 200; n++) {   // never over an existing file
      const name = `${base}${n > 1 ? ` ${n}` : ''}.png`;
      try { await writeFile(path.join(dir, name), png, {flag:'wx'}); return Response.json({name}); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    return Response.json({error:'같은 이름의 그림이 너무 많습니다.'}, {status:409});
  } catch (e) {
    return Response.json({error: ['EPERM','EACCES'].includes(e.code) ? '다운로드 폴더에 저장할 권한이 없습니다. 시스템 설정 → 개인정보 보호 및 보안 → 파일 및 폴더에서 MadBI를 허용해 주세요.' : '그림을 저장하지 못했습니다.'}, {status:500});
  }
}
