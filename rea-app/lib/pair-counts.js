export function formatValue(value) {
  if (value === null) return '(null)';
  if (value === undefined) return '(값 누락)';
  if (value === '') return '(빈 문자열)';
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

export function countPairs(rows, first, second) {
  const byFirst = new Map();
  const groups = [];
  for (const row of rows) {
    const left = row[first];
    const right = row[second];
    if (!byFirst.has(left)) byFirst.set(left, new Map());
    const bySecond = byFirst.get(left);
    if (!bySecond.has(right)) {
      const group = { left, right, count: 0 };
      bySecond.set(right, group);
      groups.push(group);
    }
    bySecond.get(right).count++;
  }
  // Stable sort keeps the global first appearance of tied pairs.
  return groups.sort((a, b) => b.count - a.count);
}
