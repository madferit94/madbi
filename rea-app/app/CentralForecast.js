'use client';

import {createContext, useCallback, useContext, useLayoutEffect, useRef, useState} from 'react';
import {forecastWindowSeries} from '../lib/forecast-window.mjs';
import {SeriesChart} from './ForecastWindow';

const Begin = createContext(null);
const Cells = createContext(null);

export function CentralForecastProvider({children}) {
  const [cells, setCells] = useState(new Map());
  const begin = useCallback(request => {
    const cell = request?.result_cell_id;
    if (!cell) return null;
    const token = Symbol();
    setCells(previous => new Map(previous).set(cell, {token}));
    function update(value) {
      setCells(previous => {
        if (previous.get(cell)?.token !== token) return previous;
        const next = new Map(previous);
        if (value) next.set(cell, {token, request, ...value});
        else next.delete(cell);
        return next;
      });
    }
    return {publish:(resultId, evidence) => update({resultId, evidence}), clear:() => update(null)};
  }, []);
  return <Begin.Provider value={begin}><Cells.Provider value={cells}>{children}</Cells.Provider></Begin.Provider>;
}

export function useCentralForecastAttempt() {
  const begin = useContext(Begin);
  const active = useRef(null);
  useLayoutEffect(() => () => active.current?.clear(), []);
  return request => {
    active.current?.clear();
    active.current = begin?.(request);
    return active.current;
  };
}

export function CentralForecast({analysisId, sourceId, inputVersion, cellId}) {
  const entry = useContext(Cells)?.get(cellId);
  return <CentralForecastOutput entry={entry} analysisId={analysisId} sourceId={sourceId}
    inputVersion={inputVersion} cellId={cellId}/>;
}

export function CentralForecastOutput({entry, analysisId, sourceId, inputVersion, cellId}) {
  const request = entry?.request;
  if (!request || request.analysis_id !== analysisId || request.source_id !== sourceId ||
      request.input_version !== inputVersion || request.result_cell_id !== cellId ||
      !entry.resultId || entry.evidence?.result?.result_id !== entry.resultId) return null;
  const series = forecastWindowSeries(request, entry.evidence);
  if (!series) return null;
  const provenance = entry.evidence.engineProvenance;
  let engineSource;
  if (provenance?.resultId === entry.resultId && provenance.runId === entry.evidence.binding.engine_run_id) {
    if (provenance.method === 'local-python') engineSource = '로컬 Python 추론';
    if (provenance.method === 'injected-function') engineSource = '서버에서 지정한 대체 추론 함수';
  }
  return <section aria-label="셀 예측 결과"><h4>예측 결과</h4>
    <p>{engineSource ? '입력 출처 미확인 · 전문 응답 출처 미확인 · 엔진 출처: ' + engineSource : '출처 미확인'}</p>
    <p>요청 {request.id} · 입력판 {inputVersion} · 셀 {cellId} · 결과 {entry.resultId}</p>
    <SeriesChart {...series}/>
  </section>;
}
