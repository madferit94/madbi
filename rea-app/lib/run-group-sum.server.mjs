import {LIST,VARCHAR,listValue} from '@duckdb/node-api';
import {groupRowLimit} from './group-sum.mjs';

// The workbook stores group means at eight decimal places, ties to even.
function roundedMean(total, count) {
  const [whole,fraction=''] = total.replace(/^-/, '').split('.');
  const raw = BigInt(whole + fraction.padEnd(10,'0'));
  const divisor = BigInt(count) * 100n;
  let units = raw / divisor;
  const twiceRemainder = (raw % divisor) * 2n;
  if (twiceRemainder > divisor || (twiceRemainder === divisor && units % 2n)) units++;
  return total.startsWith('-') ? -units : units;
}
function formatMean(units) {
  const digits = (units<0n ? -units : units).toString().padStart(9,'0');
  const fraction = digits.slice(-8).replace(/0+$/,'');
  return (units<0n ? '-' : '') + digits.slice(0,-8) + (fraction ? '.'+fraction : '');
}
export async function runGroupSum(db,rows,groupIndex,valueIndex,sort='group',operation='sum') {
  const order = sort==='descending' ? 'SUM(CAST(amount AS DECIMAL(38,10))) DESC, grp'
    : sort==='ascending' ? 'SUM(CAST(amount AS DECIMAL(38,10))) ASC, grp' : 'grp';
  const groups = [], amounts = [];
  let includedRows = 0;
  for (const row of rows) {
    const group = String(row[groupIndex] ?? '').trim();
    const amount = String(row[valueIndex] ?? '').trim();
    if (!group) continue;
    if (!amount) {
      if (operation==='mean') {groups.push(group); amounts.push(null);}
      continue;
    }
    includedRows++;
    if (!/^[+-]?(?:\d{1,28}(?:\.\d{1,10})?|\.\d{1,10})$/.test(amount))
      return {error:'값 열에는 일반 십진수(정수부 28자리·소수부 10자리 이하)가 필요합니다.'};
    groups.push(group);
    amounts.push(amount);
  }
  if (operation === 'mean') {
    const sql = `WITH selected AS (SELECT unnest(?::VARCHAR[]) AS grp, unnest(?::VARCHAR[]) AS amount)
      SELECT grp, CAST(SUM(CAST(amount AS DECIMAL(38,10))) AS VARCHAR), COUNT(amount)
      FROM selected GROUP BY grp ORDER BY grp`;
    const result = await db.runAndReadAll(sql,[listValue(groups),listValue(amounts)],[LIST(VARCHAR),LIST(VARCHAR)]);
    const means = result.getRows().map(([name,total,count])=>({name,mean:total===null ? null : roundedMean(total,count)}));
    means.sort((a,b)=>{
      if (a.mean===b.mean) return 0;
      if (a.mean===null) return 1;
      if (b.mean===null) return -1;
      return (a.mean<b.mean ? -1 : 1) * (sort==='descending' ? -1 : 1);
    });
    return {sql,includedRows,truncated:means.length>groupRowLimit,
      rows:means.slice(0,groupRowLimit).map(({name,mean})=>[name,mean===null ? null : formatMean(mean)])};
  }
  const sql = `WITH selected AS (SELECT unnest(?::VARCHAR[]) AS grp, unnest(?::VARCHAR[]) AS amount)
  SELECT grp, CAST(SUM(CAST(amount AS DECIMAL(38,10))) AS VARCHAR) AS total
  FROM selected GROUP BY grp ORDER BY ${order} LIMIT ${groupRowLimit + 1}`;
  const result = await db.runAndReadAll(sql,[listValue(groups),listValue(amounts)],[LIST(VARCHAR),LIST(VARCHAR)]);
  const output = result.getRows();
  return {sql, includedRows:groups.length, truncated:output.length>groupRowLimit,
    rows:output.slice(0,groupRowLimit).map(([name,total])=>[name,total.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')])};
}
