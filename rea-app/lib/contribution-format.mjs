// The contribution calculation retains up to six decimal places; Settings can show fewer.
import { formatWith } from './number-format.mjs';

export function formatContribution(value, signed = false) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return (signed && value > 0 ? '+' : '') + formatWith(value, {maximumFractionDigits: 6});
}
