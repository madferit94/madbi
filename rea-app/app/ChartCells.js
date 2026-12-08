'use client';

import { useMemo, useRef, useState } from 'react';
import { columnLabel, countColumn, FrequencyBars } from './ColumnFrequency';
import { matchesChart, matchesSettings } from '../lib/chart-settings';

import AppInclusion from './AppInclusion';
import ResultTitle from './ResultTitle';

export function ChartCell({ cell, number, source, version, inclusionUrl }) {
  const { settings } = cell;
  const title = '차트 셀 ' + number + ' · ' + columnLabel(settings.name, settings.column) + ' 값별 행 수';
  const matches = cell.sourceMatches !== false && matchesChart(settings, source, version);
  const groups = useMemo(() => matches ? countColumn(source.rows, settings.column) : [],
    [matches, source.rows, settings.column]);
  return <section>
    <AppInclusion cell={cell} inclusionUrl={inclusionUrl}>{included => {
      const caption = <ResultTitle cellId={cell.id} included={included}>{title}</ResultTitle>;
      return groups.length ? <FrequencyBars groups={groups} title={title} caption={caption}/> :
        <div><h3>{caption}</h3><p>{matches ? '집계할 데이터 행이 없습니다.' : '저장한 차트의 원본 열을 확인할 수 없습니다.'}</p></div>;
    }}</AppInclusion>
  </section>;
}

function settingsLabel(settings) {
  if (!settings) return '';
  return (settings.axes ?? [settings]).map(axis => columnLabel(axis.name, axis.column)).join(' × ');
}

function requestLabel(request) {
  return '요청 ' + request.number + ' · ' + settingsLabel(request.settings);
}

export function ConfiguredCellControls({ kind, settings, ready, cells, setCells, url, source, version,
  lock, busy, setBusy }) {
  const pivot = kind === 'pivot';
  const noun = pivot ? '조합표' : '차트';
  const serial = useRef(0);
  const [sending, setSending] = useState(null);
  const [pending, setPending] = useState([]);
  const [notice, setNotice] = useState(null);

  function start() {
    if (!ready || !settings || lock.current) return;
    send({ id: crypto.randomUUID(), number: ++serial.current, settings });
  }

  async function send(request) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setSending(request);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: request.id, kind, settings: request.settings }) });
      const { outcome, cell } = await response.json();
      if (response.ok && (outcome === 'created' || outcome === 'restored') && cell?.id === request.id) {
        // A previous unacknowledged insert may already precede this cell on disk.
        const list = await fetch(url, { cache: 'no-store' });
        if (!list.ok) throw new Error();
        const confirmed = await list.json();
        setCells(old => {
          const byId = new Map(old.map(item => [item.id, item]));
          for (const item of confirmed) {
            if (item.kind === 'chart' || item.kind === 'pivot' || !byId.has(item.id)) byId.set(item.id, item);
          }
          if (!byId.has(cell.id)) byId.set(cell.id, cell);
          return [...byId.values()].sort((a, b) =>
            a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
        });
        setNotice({ request, outcome, cell });
      } else if (response.status === 409 && (outcome === 'source-changed' || outcome === 'conflict')) {
        setNotice({ request, outcome });
      } else {
        throw new Error();
      }
      setPending(old => old.filter(item => item.id !== request.id));
    } catch {
      setPending(old => old.some(item => item.id === request.id) ? old : [...old, request]);
      setNotice({ request, outcome: 'unknown' });
    } finally {
      lock.current = false;
      setBusy(false);
      setSending(null);
    }
  }

  let message = '';
  if (sending) message = requestLabel(sending) + ' 추가 확인 중…';
  else if (notice) {
    const { request, outcome, cell } = notice;
    const prefix = requestLabel(request) + ' · ';
    const number = cell && cells.findIndex(item => item.id === cell.id) + 1;
    if (outcome === 'created') message = prefix + noun + '를 추가했습니다. ' +
      (number === cells.length ? '목록 하단 ' : '') + noun + ' 셀 ' + number + '.';
    if (outcome === 'restored') message = prefix + '이미 저장된 ' + noun + ' 셀 ' + number + ' 복원 완료. ' +
      (cell.sourceMatches && matchesSettings(kind, cell.settings, source, version) ? '추가 생성 0개.' : (pivot ? '원본이 달라 조합표를 표시할 수 없습니다.' : '원본이 달라 그래프를 표시할 수 없습니다.'));
    if (outcome === 'unknown') message = prefix + '저장 여부 미확인.';
    if (outcome === 'source-changed') message = prefix + '원본이 바뀌어 ' + noun + ' 셀을 추가하지 않았습니다. 현재 원본을 다시 열고 집계해 주세요.';
    if (outcome === 'conflict') message = prefix + '저장 설정을 확인할 수 없어 추가하지 않았습니다.';
  }
  const label = settingsLabel(settings);
  return <div>
    <p>{pivot ? '선택한 두 열과 순서를 이 분석에 저장합니다. 다시 열면 같은 셀에서 조합표를 볼 수 있습니다.' : '선택한 열의 차트 설정을 이 분석에 저장합니다.'}</p>
    <button type="button" disabled={!cells || !version || !ready || busy} onClick={start}>
      {pivot ? (label && label + ' · ') + '이 조합표를 Notebook 셀로 추가' : label ? label + ' 차트 새로 추가' : '이 열로 차트 셀 추가'}
    </button>
    <p role="status">{message}</p>
    {pending.length > 0 && <div><h3>저장 확인 대기</h3><ul>{pending.map(request =>
      <li key={request.id}>{requestLabel(request)} · 저장 여부 미확인{' '}
        <button type="button" disabled={busy} onClick={() => send(request)}>{requestLabel(request)} 재시도</button>
      </li>)}</ul></div>}
  </div>;
}
