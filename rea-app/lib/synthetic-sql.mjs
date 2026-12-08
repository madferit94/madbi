// The interpreter can only read this fixture. It takes no table or connection
// from the caller, and never forwards SQL text to an execution engine.
const quantities = Object.freeze([2, 5, 4]);
const select = /^SELECT\s+(COUNT\s*\(\s*\*\s*\)|SUM\s*\(\s*qty\s*\)|qty)\s+FROM\s+sample\s*;?$/i;

export function evaluateSyntheticSelect(sql) {
  if (typeof sql !== 'string' || sql.length > 512) {
    return { error: 'SQL은 512자 이내로 입력해 주세요.' };
  }
  const match = select.exec(sql.trim());
  if (!match) return { error: '허용 범위를 확인해 주세요. sample 표의 qty, SUM(qty), COUNT(*) 중 하나를 조회할 수 있습니다.' };

  const column = match[1].replace(/\s/g, '').toLowerCase();
  if (column === 'qty') return { column, values: [...quantities] };
  const value = column === 'count(*)' ? quantities.length : quantities.reduce((sum, qty) => sum + qty, 0);
  return { column, values: [value] };
}

// hash is the notebook's existing SHA-256 function for saved code.
export async function runSavedSelect(cellId, saved, hash) {
  const version = await hash(saved);
  return { cellId, version, ...evaluateSyntheticSelect(saved) };
}
