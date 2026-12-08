import { selectAll } from './analysis-engine.server.mjs';

const fail = message => { throw Object.assign(Error(message),{user:true}); };
const quote = name => '"' + name.replaceAll('"','""') + '"';

export function patternPlan(name, description) {
  const numbers = description.columns.filter(c=>/^(BIGINT|DOUBLE|INTEGER|DECIMAL|HUGEINT|FLOAT)/.test(c.type));
  const first = name === 'regression' ? numbers[0] : description.columns.find(c=>['DATE','TIMESTAMP'].includes(c.type));
  const value = numbers.find(c=>c !== first);
  return first && value ? {name,inputColumn:first.name,valueColumn:value.name} : null;
}

// Select one mean-level break only when the improvement pays for two extra
// parameters (break location and second mean) under a BIC comparison.
function changePoint(rows) {
  const n = rows.length;
  if (n < 6) fail('서로 다른 관측일이 6일 이상 필요합니다.');
  const origin = rows[0][1];
  const centered = rows.map(r=>r[1]-origin);
  const sum = centered.reduce((a,b)=>a+b,0), mean = sum/n;
  const total = centered.reduce((a,v)=>a+(v-mean)**2,0);
  let split = 0, gain = 0, left = 0, before = null, after = null;
  for (let i=1; i<=n-3; i++) {
    left += centered[i-1];
    if (i < 3) continue;
    const a = left/i, b = (sum-left)/(n-i);
    const improvement = i*(n-i)/n*(a-b)**2;
    if (improvement > gain) { gain=improvement; split=i; before=a+origin; after=b+origin; }
  }
  const detected = total > 0 && gain > total * (-Math.expm1(-2*Math.log(n)/n));
  const selected = new Set(Array.from({length:Math.min(n,150)},(_,i)=>Math.round(i*(n-1)/(Math.min(n,150)-1))));
  if (detected) { selected.add(split-1); selected.add(split); }
  return {kind:'changepoint', date:detected ? rows[split][0] : null, n,
    before:detected ? before : null, after:detected ? after : null,
    points:[...selected].sort((a,b)=>a-b).map(i=>[rows[i][0],rows[i][1],detected ? (i<split ? before : after) : mean+origin])};
}

export async function runPattern(table,name,inputColumn,valueColumn) {
  if (inputColumn===valueColumn || ![inputColumn,valueColumn].every(c=>table.columns.includes(c))) fail('서로 다른 원본 열 두 개를 선택해 주세요.');
  const x=quote(inputColumn), y=quote(valueColumn);
  const totalRows=table.rowCount ?? table.rows.length;
  if (name === 'changepoint') {
    const daily = await selectAll(table,`WITH parsed AS (SELECT TRY_CAST(${x} AS DATE) AS d, TRY_CAST(${y} AS DOUBLE) AS v FROM data)
      SELECT CAST(d AS VARCHAR), SUM(v), COUNT(*) FROM parsed WHERE d IS NOT NULL AND isfinite(v) GROUP BY d ORDER BY d`);
    return {...changePoint(daily.rows),inputColumn,valueColumn,excluded:totalRows-daily.rows.reduce((s,r)=>s+Number(r[2]),0)};
  }
  const pairs = `WITH parsed AS (SELECT TRY_CAST(${x} AS DOUBLE) AS x, TRY_CAST(${y} AS DOUBLE) AS y FROM data),
    pairs AS (SELECT * FROM parsed WHERE isfinite(x) AND isfinite(y))`;
  const [[n,slope,intercept,r2,ymin,ymax]] = (await selectAll(table,pairs+
    ' SELECT COUNT(*),regr_slope(y,x),regr_intercept(y,x),regr_r2(y,x),min(y),max(y) FROM pairs')).rows;
  if (n<3 || !Number.isFinite(slope) || !Number.isFinite(intercept)) fail('유효한 숫자 쌍 3개 이상과 서로 다른 설명 변수 값이 필요합니다.');
  const {rows:points} = await selectAll(table,pairs+` SELECT AVG(x),AVG(y) FROM
    (SELECT *,ntile(100) OVER (ORDER BY x,y) AS bucket FROM pairs) GROUP BY bucket ORDER BY bucket`);
  return {kind:name,inputColumn,valueColumn,n,excluded:totalRows-n,slope,intercept,r2:ymin===ymax || !Number.isFinite(r2) ? null : Math.max(0,Math.min(1,r2)),points};
}
