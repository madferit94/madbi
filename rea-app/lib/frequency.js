export function columnLabel(name, index) {
  return (index + 1) + '열 · ' + (name || '(이름 없음)');
}

export function displayValue(value) {
  if (value === '') return '(빈 문자열)';
  if (value === null || value === undefined) return '(값 없음)';
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

export function countColumn(rows, column) {
  const counts = new Map();
  for (const row of rows) {
    const value = row[Number(column)];
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  // Stable sorting preserves the Map's first-seen order for equal counts.
  return [...counts].sort((a, b) => b[1] - a[1]);
}
