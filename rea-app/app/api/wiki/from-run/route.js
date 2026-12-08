import { isAllowedLocalRequest } from '../../../../lib/local-api-host.mjs';
import { readRun, loadTable } from '../../../../lib/analysis-agent.server.mjs';
import { savePage } from '../../../../lib/wiki.server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const AGENT = {codex:'Codex', claude:'Claude Code', antigravity:'Antigravity'};
const table = r => !r?.columns?.length ? '' : ['| ' + r.columns.join(' | ') + ' |', '|' + r.columns.map(() => ' --- |').join(''),
  ...r.rows.slice(0, 20).map(row => '| ' + row.map(v => v === null ? '' : String(v).replaceAll('|', '\\|')).join(' | ') + ' |')].join('\n');

function contributionSection(result, answer) {
  if (result?.kind !== 'contribution') return [];
  const signed = value => value > 0 ? '+' + value : String(value);
  const percent = value => value == null ? '계산 불가' : value + '%';
  const {earlier, later} = result;
  return [
    '## 기여도 분해', `날짜 열 ${result.timeColumn} · 합산한 값 ${result.valueColumn} · 구분 열 ${result.groupColumn}`, '',
    `- 직전 ${result.weeks}주 (${earlier.from} ~ ${earlier.to}) 합계 ${earlier.total}`,
    `- 최근 ${result.weeks}주 (${later.from} ~ ${later.to}) 합계 ${later.total}`,
    `- 전체 변화 ${signed(result.totalDelta)} · 변화율 ${percent(result.totalChangePct)}`, '',
    '### 구분별 내역',
    ...result.items.map(item => `- ${JSON.stringify(item.name)}: ${item.before} → ${item.after} · 변화 ${signed(item.delta)} · 변화율 ${percent(item.changePct)} · 전체 변화 비중 ${percent(item.sharePct)}`),
    ...(answer ? ['', '### 전문 에이전트 결과 해석', answer] : []), '',
  ];
}

// Save an analysis cell as a wiki page: question, answer, key rows, code.
export async function POST(request) {
  if (!isAllowedLocalRequest('POST', request.headers.get('host'), request.headers.get('origin'))) return new Response(null, {status:403});
  const {analysisId, runId} = await request.json().catch(() => ({}));
  const run = await readRun(String(analysisId ?? ''), String(runId ?? ''));
  if (!run) return Response.json({error:'분석 셀을 찾을 수 없습니다.'}, {status:404});
  const source = await loadTable(run.analysisId).catch(() => null);
  const b = run.specialistResult?.backtest;
  const an = run.specialistResult?.kind === 'anomaly' ? run.specialistResult : null;
  const st = run.specialistResult?.kind === 'stattest' ? run.specialistResult : null;
  const body = [
    `> 질문: ${run.question}`, '', `- 원본: ${source?.name ?? run.sourceId} (${run.rows}행)`, `- 에이전트: ${AGENT[run.agent]}${run.model ? ' · ' + run.model : ''}`,
    `- 실행: ${new Date(run.createdAt).toLocaleString('ko-KR')}`, '',
    ...contributionSection(run.specialistResult, run.specialistAnswer),
    ...(run.answer ? [run.answerStale ? '## 결과 해석 (코드 수정·파라미터 변경 전 결과 기준 — 아래 표와 다를 수 있음)' : '## 결과 해석', run.answer, ''] : []),
    ...(run.result ? ['## 결과 (앞 20행)', table(run.result), ''] : []),
    ...(b ? ['## Timestral 백테스트', `- 평균 오차 ${b.mape}% (MAE ${b.mae}) · 기준(지난주 값) ${b.naiveMape}% (MAE ${b.naiveMae}) · 구간 적중 ${b.coverage}/${b.total}`,
      ...(run.specialistAnswer ? ['', run.specialistAnswer] : []), ''] : []),
    ...(an ? ['## 이상치 탐지 (로컬 통계)', `- ${an.total}${an.grain === 'day' ? '일' : '주'} 중 ${an.anomalies.length}개 · 기준: 이웃 중앙값 대비 로버스트 z > ${an.threshold}`,
      ...an.anomalies.slice(0, 20).map(x => `- ${x.t}: ${x.value} (기대 ${Math.round(x.expected)}, ${x.diffPct > 0 ? '+' : ''}${x.diffPct}%)`),
      ...(run.specialistAnswer ? ['', run.specialistAnswer] : []), ''] : []),
    ...(st ? ['## 통계 검정 (로컬 계산)', `- ${st.test.name}: 통계량 ${st.test.statistic}, p=${st.test.p} → ${st.significant ? '유의수준 0.05에서 차이 있음' : '유의한 차이 없음'}` +
        (st.test.ci ? ` · 평균 차이 ${st.test.diff} (95% CI ${st.test.ci[0]} ~ ${st.test.ci[1]})` : ''), `- ${st.robust.name}: p=${st.robust.p}`,
      ...st.groups.map(g => `- ${g.group}: n=${g.n}, 평균 ${g.mean}, 표준편차 ${g.sd}`),
      ...(run.specialistAnswer ? ['', run.specialistAnswer] : []), ''] : []),
    ...(run.specialistResult?.kind === 'correlation' ? ['## 상관 분석 (로컬 계산)', ...run.specialistResult.strongest.slice(0, 8).map(p => `- ${p.x} × ${p.y}: r=${p.pearson} (p=${p.pearsonP}), ρ=${p.spearman}, n=${p.n}`),
      ...(run.specialistAnswer ? ['', run.specialistAnswer] : []), ''] : []),
    ...(['changepoint','regression'].includes(run.specialistResult?.kind) ? ['## 전문 계산 결과',
      JSON.stringify(Object.fromEntries(Object.entries(run.specialistResult).filter(([key])=>key !== 'points'))),run.specialistAnswer ?? '', ''] : []),
    ...(run.note ? ['## 가정·주의', run.note, ''] : []),
    ...(run.steps?.length ? ['## 실행한 코드', ...run.steps.flatMap((s, i) => [`${i + 1}. ${s.purpose || ''}`, '```' + s.language, s.code, '```'])] : []),
  ].join('\n');
  try {
    const page = await savePage({title: run.title, type: 'analysis', tags: [source?.name ?? run.sourceId].filter(Boolean), body,
      source: `madbi:analysis/${run.analysisId}#${run.id}`});
    return Response.json({slug: page.slug, title: page.title});
  } catch (e) { return Response.json({error: e.user ? e.message : '저장하지 못했습니다.'}, {status: 500}); }
}
