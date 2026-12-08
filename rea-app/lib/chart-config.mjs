export const CHART_TYPES = [
  ['bar','막대'], ['hbar','가로 막대'], ['stacked','누적 막대'], ['stacked100','100% 누적 막대'],
  ['line','선'], ['area','영역'], ['scatter','산점도'], ['histogram','히스토그램'], ['box','상자 그림'],
  ['donut','도넛(구성비)'], ['heatmap','열 지도'], ['waterfall','폭포(증감 누적)'], ['none','차트 없음']
];
const extendedTypes = new Set(['hbar','histogram','box','stacked100','donut','heatmap','waterfall']);
// One value column per item: a share of the whole, a running total, or a cell of a grid.
export const isSingleValueChart = type => type === 'donut' || type === 'heatmap' || type === 'waterfall';
export const isExtendedChart = type => extendedTypes.has(type);
export const isDistributionChart = type => type === 'histogram' || type === 'box';
export const MIN_BINS = 5;
export const MAX_BINS = 40;

const sqlNumber = /^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|FLOAT|DOUBLE|REAL|DECIMAL)(?:\(|$)/;
const blank = value => value == null || (typeof value === 'string' && value.trim() === '');

// SQL carries column types even for empty results. Python results and older saved cells
// are identified by their actual values. Wide integer IDs kept as text are never rounded.
export function numericChartColumns(result) {
  return result.columns.filter((_, index) => {
    const type = result.types?.[index];
    if (type && !sqlNumber.test(type)) return false;
    return (type || result.rows.length > 0) &&
      result.rows.every(row => blank(row[index]) || Number.isFinite(row[index]));
  });
}

export function validExtendedChart(chart, result) {
  if (!Array.isArray(chart.y) || !chart.y.length || (isDistributionChart(chart.type) && chart.y.length !== 1)) return false;
  if (!isDistributionChart(chart.type) && !chart.x) return false;
  if (chart.series && (chart.y.length !== 1 || chart.series === chart.x || chart.y.includes(chart.series))) return false;
  if (isSingleValueChart(chart.type) && chart.y.length !== 1) return false;
  if ((chart.type === 'donut' || chart.type === 'waterfall') && chart.series) return false;
  if (chart.type === 'heatmap' && !chart.series) return false;
  if (chart.bins !== undefined && (!Number.isInteger(chart.bins) || chart.bins < MIN_BINS || chart.bins > MAX_BINS)) return false;
  if (!result) return true;
  const numeric = numericChartColumns(result);
  return (!chart.x || result.columns.includes(chart.x)) && (!chart.series || result.columns.includes(chart.series)) &&
    chart.y.every(column => numeric.includes(column));
}
