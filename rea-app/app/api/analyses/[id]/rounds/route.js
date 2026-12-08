import { randomUUID } from 'node:crypto';
import { currentRound, familySettings, readyFamily } from '../../../../../lib/round-family.server.mjs';
import { isAllowedLocalRequest } from '../../../../../lib/local-api-host.mjs';
import { cloneRoundCells, snapshotRoundCells, readTables } from '../../../../../lib/analysis-agent.server.mjs';
import { prepareRoundSource } from '../../../../../lib/round-source.server.mjs';
import { relatedRounds, beginRound, finishRound } from '../../../../../lib/round-state.server.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reservations = globalThis[Symbol.for('madbi.round-requests')] ??= new Set();
const fail = (message, status) => Object.assign(new Error(message), {status});
async function parentInfo(id) {
  const {current, sourceId} = await currentRound(id);
  let blockedReason = null;
  if ((await readTables(id)).length) blockedReason = '갱신 불가: 추가 표를 쓰는 보고서';
  else if (!sourceId.startsWith('csv-')) blockedReason = '갱신 불가: 단일 CSV 원본이 필요합니다.';
  return {current, blockedReason};
}

function errorResponse(error) {
  const status = error.status ?? (error.user ? 422 : 500);
  if (status >= 500) console.error('Round refresh failed', error);
  return Response.json({error:status >= 500 ? '회차를 만들거나 읽지 못했습니다. 이전 회차에서 다시 시도해 주세요.' : error.message}, {status});
}
function allowed(request) {
  return isAllowedLocalRequest(request.method, request.headers.get('host'), request.headers.get('origin'));
}
export async function GET(request, {params}) {
  if (!allowed(request)) return new Response(null,{status:403});
  try {
    const {current, blockedReason} = await parentInfo((await params).id);
    const rounds = readyFamily(current);
    return Response.json({current, rounds, blockedReason}, {headers:{'Cache-Control':'no-store'}});
  } catch (error) { return errorResponse(error); }
}

export async function POST(request, {params}) {
  if (!allowed(request)) return new Response(null,{status:403});
  let source, reservation;
  try {
    const mode = new URL(request.url).searchParams.get('mode');
    if (!['create','check'].includes(mode)) throw fail('갱신 방식을 확인해 주세요.', 400);
    const {current,blockedReason} = await parentInfo((await params).id);
    if (blockedReason) throw fail(blockedReason,422);
    source = await prepareRoundSource(request);
    if (mode === 'check') return Response.json(await source.check(current.id, current.keyColumns));
    const snapshot = await snapshotRoundCells(current.id);
    const key = [current.id, source.sourceSha256, snapshot.settingsHash].join('/');
    if (reservations.has(key)) throw fail('같은 파일과 조건으로 회차를 만드는 중입니다.',409);
    reservations.add(key);
    reservation = key;
    const check = await source.check(current.id, current.keyColumns);
    if (!check.ok) return Response.json({...check,error:check.blockedReason || '사전 검사 결과를 확인해 주세요.'},{status:422});
    if (JSON.stringify(familySettings(current).keyColumns) !== JSON.stringify(current.keyColumns))
      throw fail('검사 중 행 키가 바뀌었습니다. 다시 확인해 주세요.',409);
    let family = relatedRounds(current.rootId);
    const candidates = family.filter(r => r.parentId === current.id && r.sourceSha256 === source.sourceSha256 && r.status !== 'failed');
    const previous = candidates.find(r => r.settingsHash === snapshot.settingsHash);
    if (previous?.status === 'ready') return Response.json({id:previous.id});
    if (previous) throw fail('같은 파일과 조건으로 회차를 만드는 중입니다.',409);
    const legacy = candidates.filter(r => r.settingsHash === snapshot.legacySettingsHash && r.status === 'ready');
    for (const candidate of legacy) {
      // Check the old child's actual copied settings without migrating its files.
      try {
        const saved = await snapshotRoundCells(candidate.id);
        if (saved.settingsHash === snapshot.settingsHash) return Response.json({id:candidate.id});
      } catch (error) {
        if (!error.user) throw error;
        // A child with extra tables no longer matches the parent's single-source notebook.
      }
    }
    // Another request may have created a sibling while old children were read.
    // Reserve the family number and publish building without another await.
    if (legacy.length) family = relatedRounds(current.rootId);
    const id = randomUUID();
    const number = Math.max(1,...family.filter(r=>r.status !== 'failed').map(r=>r.number))+1;
    const record = {rootId:current.rootId,parentId:current.id,number,sourceSha256:source.sourceSha256,
      settingsHash:snapshot.settingsHash,status:'building',createdAt:new Date().toISOString(),keyColumns:current.keyColumns};
    beginRound(id,record);
    try {
      await source.persist(id);
      await source.cleanup();
      source = null;
      await cloneRoundCells(id,snapshot);
      if (JSON.stringify(familySettings(current).keyColumns) !== JSON.stringify(record.keyColumns))
        throw fail('계산 중 행 키가 바뀌었습니다. 새 행 키로 다시 시도해 주세요.',409);
      finishRound(id,record,'ready');
    } catch (error) {
      finishRound(id,record,'failed');
      throw error;
    }
    return Response.json({id});
  } catch (error) { return errorResponse(error); }
  finally {
    if (reservation) reservations.delete(reservation);
    if (source) await source.cleanup();
  }
}
