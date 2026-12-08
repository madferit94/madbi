import {createHash, randomUUID} from 'node:crypto';

const revisions = globalThis[Symbol.for('madbi.workbook.revisions.v1')] ??= new Map();
const lifetime = 15 * 60 * 1000;
export function rememberRevision(bytes) {
  const now = Date.now();
  for (const [id,item] of revisions) if (item.until <= now) revisions.delete(id);
  if (revisions.size >= 16) revisions.delete(revisions.keys().next().value);
  const id = randomUUID();
  revisions.set(id,{bytes, until:now+lifetime, sha:createHash('sha256').update(bytes).digest('hex')});
  return id;
}
export function downloadRevision(id) {
  const item = revisions.get(id);
  if (!item || item.until <= Date.now()) {
    revisions.delete(id);
    return Response.json({error:'파일 준비 시간이 지났습니다. 다시 준비해 주세요.'},{status:404,headers:{'Cache-Control':'no-store'}});
  }
  return new Response(item.bytes,{headers:{'Cache-Control':'no-store','Content-Type':'application/octet-stream',
    'Content-Length':String(item.bytes.length),'Content-Disposition':'attachment; filename="madbi-'+id+'.madbi"',
    'X-MadBI-Workbook-SHA256':item.sha}});
}
