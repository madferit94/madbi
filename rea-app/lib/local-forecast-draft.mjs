import { weeklyHorizon } from './local-forecast-plan.mjs';
const present = value => typeof value === 'string' && value.trim().length > 0;
export const isForecastTarget = cell => cell?.kind === 'text' && present(cell.id);

export function checkForecastDraft({ analysisId, source, version, cells }, selection) {
  if (![analysisId, source?.id, version].every(present) || !Array.isArray(source.columns)) {
    return { reason: '현재 분석과 원본 판본을 확인할 수 없습니다.' };
  }
  if (!Array.isArray(cells)) return { reason: '현재 노트북의 셀 목록을 확인할 수 없습니다.' };
  if (!cells.some(isForecastTarget)) return { reason: '결과를 받을 텍스트 셀이 없습니다.' };
  function selectedColumn(value) {
    if (!/^(0|[1-9]\d*)$/.test(value)) return null;
    const index = Number(value);
    return typeof source.columns[index] === 'string' ? { index, name: source.columns[index] } : null;
  }
  const time = selectedColumn(selection?.time);
  const value = selectedColumn(selection?.value);
  if (!time) return { reason: '시간 열을 선택해 주세요.' };
  if (!value) return { reason: '값 열을 선택해 주세요.' };
  if (time.index === value.index) return { reason: '시간 열과 값 열을 서로 다르게 선택해 주세요.' };
  const horizon = Number(selection.horizon);
  if (String(selection.horizon) !== String(weeklyHorizon)) return { reason: `현재 로컬 엔진은 ${weeklyHorizon}주 예측만 지원합니다.` };
  if (!cells.some(cell => isForecastTarget(cell) && cell.id === selection.cellId)) {
    return { reason: '결과를 받을 텍스트 셀을 선택해 주세요.' };
  }
  return { input: { analysis_id: analysisId, source_id: source.id, input_version: version,
    time_column: time, value_column: value, horizon, result_cell_id: selection.cellId } };
}

export function forecastDraftInput(scope, selection) {
  return checkForecastDraft(scope, selection).input ?? null;
}
