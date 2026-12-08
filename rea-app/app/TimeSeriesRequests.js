'use client';

import { useEffect, useRef, useState } from 'react';

import { readRequestRows, saveRequest } from '../lib/time-series-request-list.mjs';
import { snapshotUnsentRequest } from '../lib/time-series-response.mjs';

import { draftPlan, validPlan } from '../lib/local-forecast-plan.mjs';
import { forecastWindowSeries } from '../lib/forecast-window.mjs';
import { useCentralForecastAttempt } from './CentralForecast';
import ForecastPreparation from './ForecastPreparation';

const forecastHoldReasons = {
  request_changed: '요청 또는 현재 입력판을 확인할 수 없습니다.',
  missing_plan: '저장된 결과 셀과 예측 계획이 필요합니다.',
  owners_unconfigured: '전문 기록 조회가 연결되지 않아 승인된 계획과 전문 응답을 확인할 수 없습니다.',
  dispatch_unverified: '같은 요청과 계획의 전문 발신 기록을 확인할 수 없습니다.',
  approval_unverified: '같은 요청과 계획에 대한 전문 적합 응답을 확인할 수 없습니다.',
  cell_unavailable: '저장된 결과 셀을 현재 분석에서 확인할 수 없습니다.',
};

function PrepareRequest({ row, analysisId, sourceId, displayedVersion }) {
  const [snapshot, setSnapshot] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [check, setCheck] = useState('idle');
  const [execution, setExecution] = useState('');
  const executing = useRef(false);
  const beginCentral = useCentralForecastAttempt();
  async function execute() {
    if (!snapshot || executing.current) return;
    executing.current = true;
    const central = beginCentral(snapshot);
    setExecution('확인 중…');
    try {
      const url = '/api/analyses/' + encodeURIComponent(analysisId) + '/time-series-requests/' +
        encodeURIComponent(snapshot.id) + '/execute';
      const response = await fetch(url, {method:'POST', cache:'no-store', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({input_version:snapshot.input_version})});
      const result = await response.json();
      if (response.ok && result.status === 'completed' && forecastWindowSeries(snapshot, result.forecastEvidence)) {
        central?.publish(result.resultId, result.forecastEvidence);
        setEvidence(result.forecastEvidence);
        setExecution('');
      } else if (result.status === 'hold' && Object.hasOwn(forecastHoldReasons, result.reason)) {
        setExecution('미실행 · ' + forecastHoldReasons[result.reason]);
      } else {
        setExecution('실행 결과를 확인하지 못했습니다.');
      }
    } catch {
      setExecution('실행 결과를 확인하지 못했습니다.');
    } finally { executing.current = false; }
  }
  async function prepare() {
    const central = beginCentral(snapshotUnsentRequest(row));
    setCheck('checking');
    try {
      const url = '/api/analyses/' + encodeURIComponent(analysisId) + '/time-series-requests/' +
        encodeURIComponent(row.id) + '/prepare';
      const response = await fetch(url, { method: 'POST', cache: 'no-store' });
      if (!response.ok) throw new Error();
      const verdict = await response.json();
      if (verdict.status === 'ready' && verdict.version === row.input_version && verdict.version === displayedVersion) {
        const prepared = snapshotUnsentRequest(row);
        const cached = forecastWindowSeries(prepared, verdict.forecastEvidence) ? verdict.forecastEvidence : null;
        if (cached) central?.publish(verdict.resultId, cached);
        setEvidence(cached);
        setSnapshot(prepared);
        setCheck('idle');
      } else {
        setCheck(verdict.status === 'changed' || verdict.status === 'ready' ? 'changed' : 'unavailable');
      }
    } catch {
      setCheck('unavailable');
    }
  }
  const available = row.analysis_id === analysisId && row.source_id === sourceId &&
    row.input_version === displayedVersion && Boolean(snapshotUnsentRequest(row));
  return <div>
    <button type="button" disabled={!available || Boolean(snapshot) || check === 'checking'}
      onClick={prepare}>미전송 요청 준비</button>
    <p role="status">{!available ? '현재 원본과 요청 당시 버전 또는 미전송 상태를 확인할 수 없어 준비할 수 없습니다.' :
      check === 'checking' ? '서버에서 원본 버전을 확인하고 있습니다.' :
      check === 'changed' ? '원본 버전이 달라 준비하지 않았습니다. 분석을 다시 열어 주세요.' :
      check === 'unavailable' ? '서버에서 요청과 원본을 확인할 수 없어 준비하지 않았습니다.' :
      snapshot ? <>준비한 요청 <code>{snapshot.id}</code> · 입력 버전 <code>{snapshot.input_version}</code> · 서버 버전 확인 · 준비 단계에서 전송하지 않음</> : null}</p>
    {available && snapshot && <>
      {!evidence && <button type="button" disabled={execution === '확인 중…'} onClick={execute}>저장된 계획으로 로컬 예측 실행</button>}
      <p role="status">{evidence ? '현재 실행 결과 · 완료 · 결과 창에서 확인해 주세요.' :
        execution || '현재 실행 결과 · 확인된 결과 없음'}</p>
      <ForecastPreparation sourceId={sourceId} request={snapshot} evidence={evidence}/>
    </>}
  </div>;
}

function compareVersions(current, recorded) {
  if (!current || !recorded) return '비교 불가';
  return current === recorded ? '일치' : '다름';
}

export default function TimeSeriesRequests(props) {
  return <RequestList key={props.analysisId} {...props}/>;
}

function RequestList({ analysisId, sourceId, displayedVersion, draft }) {
  const url = '/api/analyses/' + analysisId + '/time-series-requests';
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(null);
  const [listRevision, setListRevision] = useState(0);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        setRows(await readRequestRows(url, fetch, controller.signal));
      } catch {
        if (!controller.signal.aborted) setError('기록을 불러오지 못했습니다. 분석을 다시 열어 주세요.');
      }
    }
    load();
    return () => controller.abort();
  }, [url]);

  async function save() {
    setSaving(true);
    setError('');
    try {
      const result = await saveRequest(url, requestId);
      if (result.status === 'saved') {
        setRows(result.rows);
        setListRevision(n => n + 1);
      }
      else if (result.status === 'saved_list_unavailable') setNeedsRefresh(true);
      else if (result.status === 'rejected') {
        setError(result.code === 'invalid_request_id'
          ? '요청 ID 형식이 올바르지 않습니다. 기록 버튼을 다시 누르면 새 ID로 요청합니다.'
          : '현재 분석과 원본에 일치하는 요청 기록을 찾지 못했습니다. 분석을 다시 열어 원본과 기록 목록을 확인해 주세요.');
      } else setError('요청이 저장됐는지 확인하지 못했습니다. 이 화면에서 바로 다시 시도하면 같은 요청 ID를 사용합니다. 새로고침했거나 화면을 떠났다가 돌아왔다면, 다시 기록하기 전에 아래 로컬 기록 목록을 먼저 확인해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  async function saveDraftCell() {
    setSaving(true);
    setError('');
    try {
      const { id, analysis_id, source_id, input_version, result_cell_id } = draft;
      const payload = { id, analysis_id, source_id, input_version, result_cell_id, ...draftPlan(draft) };
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
      if (response.status === 409) {
        setError('초안과 일치하는 원본 판본 및 결과 셀을 확인할 수 없습니다. 분석을 다시 열어 주세요.');
        return;
      }
      if (!response.ok) throw new Error();
      const row = await response.json();
      if (Object.keys(payload).some(key => row[key] !== payload[key])) throw new Error();
      setRows(previous => [...previous.filter(item => item.id !== id), row]);
    } catch {
      setError('셀 지정 저장을 확인하지 못했습니다. 같은 초안으로 재시도하거나 목록을 다시 확인해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  async function reloadList() {
    setSaving(true);
    try {
      setRows(await readRequestRows(url));
      setListRevision(n => n + 1);
      setNeedsRefresh(false);
    } catch {
      setNeedsRefresh(true);
    } finally {
      setSaving(false);
    }
  }

  return <div>
    <p>이 Mac의 로컬 분석 DB에 요청 ID, 분석 ID, 원본 ID, 전송·전문 세션·엔진 상태와 새 요청의 기록 시각을 저장합니다. CSV 원본 ID는 저장된 표의 버전을 겸합니다. 기본 제공 표는 요청 당시 내용의 식별값을 함께 기록합니다. CSV 본문은 복사하지 않습니다.</p>
    <p>이전 요청이 저장됐는지 확실하지 않다면, 다시 기록하기 전에 아래 로컬 기록 목록에서 기록 시각을 확인해 주세요.</p>
    {draft && <button type="button" disabled={!rows || saving || needsRefresh || rows.some(row => row.id === draft.id)}
      onClick={saveDraftCell}>초안의 결과 셀을 로컬 요청에 저장</button>}
    <button type="button" disabled={rows === null || saving || needsRefresh} onClick={save}>시계열 요청을 로컬에 기록</button>
    {needsRefresh && <>
      <p role="status">요청을 기록했습니다. 목록을 갱신하지 못했습니다.</p>
      <button type="button" disabled={saving} onClick={reloadList}>목록 다시 불러오기</button>
    </>}
    {error && <p role="alert">{error}</p>}
    {rows === null && !error && <p role="status">로컬 기록 목록을 불러오는 중입니다.</p>}
    {rows?.length === 0 && !needsRefresh && !saving && !error && <p>조회된 로컬 요청 기록이 없습니다.</p>}
    {rows?.length > 0 && <ul aria-label="시계열 로컬 요청 기록">{rows.map(row => <li key={row.id}>
      요청 ID <code>{row.id}</code> · 분석 ID <code>{row.analysis_id}</code> · 원본 ID <code>{row.source_id}</code>
      <p>요청 당시 원본 버전 · <code style={{ overflowWrap: 'anywhere' }}>{row.input_version ?? '미상'}</code></p>
      <p>현재 원본과 요청 당시 입력 버전 · {compareVersions(displayedVersion, row.input_version)}</p>
      {row.result_cell_id && <p>저장된 결과 셀 · <code>{row.result_cell_id}</code></p>}
      {row.result_cell_id && <p>{validPlan(row)
        ? `저장된 예측 계획 · 시간 ${row.time_column_index + 1}번 열 · 값 ${row.value_column_index + 1}번 열 · ${row.horizon}주`
        : '저장된 예측 계획 없음'}</p>}
      <p>기록 시각 · {row.recorded_at ?? '시각 미상'}</p>
      <p>요청 기록 시점 상태 · {row.delivery === 'not_sent' && '미전송'} · {row.session_status === 'disconnected' && '전문 세션 미연결'} · {row.engine_status === 'not_run' && '엔진 미실행'}</p>
      <PrepareRequest key={JSON.stringify([listRevision, analysisId, sourceId, displayedVersion, row.analysis_id, row.source_id,
        row.input_version, row.result_cell_id, row.time_column_index, row.value_column_index, row.horizon, row.delivery, row.session_status, row.engine_status])}
        row={row} analysisId={analysisId} sourceId={sourceId} displayedVersion={displayedVersion}/>
    </li>)}</ul>}
  </div>;
}
