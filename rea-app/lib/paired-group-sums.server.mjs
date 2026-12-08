import {LIST,VARCHAR,listValue} from '@duckdb/node-api';
import {groupRowLimit} from './group-sum.mjs';

export async function pairedGroupSums(db,rows,group,numerator,denominator) {
  const selected=[];
  for (const row of rows) {
    const label=String(row[group] ?? '').trim();
    if (!label) continue;
    const amounts=[numerator,denominator].map(i=>String(row[i] ?? '').trim());
    if (amounts.some(n=>n && !/^[+-]?(?:\d{1,28}(?:\.\d{1,10})?|\.\d{1,10})$/.test(n)))
      return {error:'합계 열에는 숫자 또는 빈 값만 사용할 수 있습니다.'};
    selected.push(listValue([label,...amounts.map(n=>n || null)]));
  }
  const result=await db.runAndReadAll(`SELECT r[1] AS grp,
    CAST(SUM(CAST(r[2] AS DECIMAL(38,10))) AS VARCHAR),
    CAST(SUM(CAST(r[3] AS DECIMAL(38,10))) AS VARCHAR)
    FROM UNNEST(?) AS csv(r) GROUP BY grp ORDER BY grp LIMIT ${groupRowLimit+1}`,
    [listValue(selected)],[LIST(LIST(VARCHAR))]);
  const groups=result.getRows();
  return {truncated:groups.length>groupRowLimit,rows:groups.slice(0,groupRowLimit)};
}
