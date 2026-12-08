// How numbers are shown, in one place. The app-wide choice comes from Settings
// (decimal places; how large numbers on charts are shortened); a cell's table tools
// can give one column its own format. Display only: results are never changed.
export const DECIMAL_CHOICES = ['auto', 0, 1, 2, 3, 4];
export const COMPACT_CHOICES = [['k', '154k'], ['man', '15.4만'], ['none', '153,597']];
export const NUMBER_KINDS = [['plain', '숫자'], ['percent', '퍼센트 (0.58 → 58%)'], ['percent-raw', '퍼센트 (58 → 58%)'], ['won', '원']];
export const validDecimals = d => d === 'auto' || (Number.isInteger(d) && d >= 0 && d <= 4);
export const validCompact = c => COMPACT_CHOICES.some(([key]) => key === c);
const kinds = new Set(NUMBER_KINDS.map(([key]) => key));
// {column, kind, decimals} for one column, or null.
export function validNumberSpec(s) {
  if (!s || typeof s.column !== 'string' || !s.column || s.column.length > 120 || !kinds.has(s.kind)) return null;
  const decimals = s.decimals ?? 'auto';
  return validDecimals(decimals) ? { column: s.column, kind: s.kind, decimals } : null;
}

const prefs = { decimals: 'auto', compact: 'k' };
export function setNumberPrefs(settings) {
  if (validDecimals(settings?.numberDecimals)) prefs.decimals = settings.numberDecimals;
  if (validCompact(settings?.chartCompact)) prefs.compact = settings.chartCompact;
}
export const numberPrefs = () => ({ ...prefs });

const made = new Map();
function grouped(options) {
  const key = JSON.stringify(options);
  if (!made.has(key)) made.set(key, new Intl.NumberFormat('ko-KR', options));
  return made.get(key);
}
const upTo = fallback => ({ maximumFractionDigits: prefs.decimals === 'auto' ? fallback : prefs.decimals });
const trimmed = (v, digits) => v.toFixed(digits).replace(/\.0+$/, '');

// Tables, number cards, tooltips: the whole number with thousands separators.
export const formatNumber = (v, fallback = 4) => grouped(upTo(fallback)).format(v);
// A table cell: a year in a year-like column (season, year, 연도, 시즌 …) is a label, so no thousands separator (2026, not 2,026).
const YEAR_COLUMN = /(^|[^a-z])(year|yr|season)([^a-z]|$)|연도|년도|시즌|^년$|^해$/i;
export const isYearCell = (v, column) => Number.isInteger(v) && v >= 1000 && v <= 2999 && typeof column === 'string' && YEAR_COLUMN.test(column);
// An identifier (race_key, order_id, 번호 …) is a label too: 9693, not 9,693.
const ID_COLUMN = /(^|[_\s])(key|id|code)$|^(key|id|code)$|번호$|코드$|아이디$/i;
export const isIdCell = (v, column) => Number.isInteger(v) && typeof column === 'string' && ID_COLUMN.test(column);
export const formatCell = (v, column, fallback = 4) => isYearCell(v, column) || isIdCell(v, column) ? String(v) : formatNumber(v, fallback);
// Screens with their own precision (statistics tables, round comparison): that precision while
// Settings says 자동, the chosen number of decimals otherwise (exact: always that many digits).
export const formatWith = (v, auto, exact = false) => grouped(prefs.decimals === 'auto' ? auto
  : exact ? { minimumFractionDigits: prefs.decimals, maximumFractionDigits: prefs.decimals } : { maximumFractionDigits: prefs.decimals }).format(v);
// Value labels drawn on charts: shortened the way Settings says.
export function formatCompact(v) {
  const size = Math.abs(v);
  if (prefs.compact === 'k') { if (size >= 1e6) return trimmed(v / 1e6, 1) + 'M'; if (size >= 1e4) return (v / 1e3).toFixed(0) + 'k'; }
  if (prefs.compact === 'man') { if (size >= 1e8) return trimmed(v / 1e8, 1) + '억'; if (size >= 1e4) return trimmed(v / 1e4, 1) + '만'; }
  return grouped(upTo(2)).format(v);
}
// Axis ticks are always shortened (space is fixed); 만·억 when that is the chosen style.
export function formatAxis(v) {
  const size = Math.abs(v);
  if (prefs.compact === 'man') { if (size >= 1e8) return trimmed(v / 1e8, 1) + '억'; if (size >= 1e4) return trimmed(v / 1e4, 1) + '만'; }
  else { if (size >= 1e6) return (v / 1e6).toFixed(1) + 'M'; if (size >= 1e4) return (v / 1e3).toFixed(0) + 'k'; }
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
}
// One column's own format (table tools): a fixed number of decimals is shown exactly.
export function formatSpec(v, spec) {
  const percent = spec.kind === 'percent' || spec.kind === 'percent-raw';
  const options = spec.decimals === 'auto' || spec.decimals == null ? { maximumFractionDigits: percent ? 2 : spec.kind === 'won' ? 0 : 4 }
    : { minimumFractionDigits: spec.decimals, maximumFractionDigits: spec.decimals };
  const text = grouped(options).format(spec.kind === 'percent' ? v * 100 : v);
  return percent ? text + '%' : spec.kind === 'won' ? text + '원' : text;
}
export const specLabel = spec => NUMBER_KINDS.find(([key]) => key === spec.kind)[1].replace(/ \(.*/, '') + (spec.decimals === 'auto' ? '' : ` · 소수 ${spec.decimals}자리`);
