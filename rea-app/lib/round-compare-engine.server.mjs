import { chmod } from 'node:fs/promises';
import { DuckDBInstance, listValue, LIST, VARCHAR } from '@duckdb/node-api';
import { loadRoundSource, normalizedRoundColumn } from './analysis-engine.server.mjs';
import { normalizeMetric, metricFilterSql, metricAggregateSql } from './round-metrics.server.mjs';

const ident = value => '"' + value.replaceAll('"','""') + '"';
const literal = value => "'" + value.replaceAll("'","''") + "'";
const bad = message => Object.assign(Error(message), {status:422});
const options = {threads:'2', autoinstall_known_extensions:'false', autoload_known_extensions:'false', max_memory:'2GB'};

async function records(db, sql, args = []) {
  return (await db.runAndReadAll(sql, args)).getRowObjectsJson();
}

const exactType = /^(U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|DECIMAL\()/;
const floatType = /^(REAL|FLOAT|DOUBLE)$/;
const numericType = type => exactType.test(type) || floatType.test(type);
const referenced = metric => [...(metric.groupBy ?? []),...(metric.filters ?? []).map(f=>f.column),
  ...(metric.numerator?.filters ?? []).map(f=>f.column),...(metric.sumColumn ? [metric.sumColumn] : [])];

// DuckDB normally promotes mixed integer/float columns to DOUBLE. Check that
// this promotion cannot collapse two distinct original values, especially IDs.
async function representable(db, side, c, expression) {
  const field=ident(c.name);
  return !(await records(db, `SELECT 1 AS bad FROM ${side}_clean WHERE ${field} IS NOT NULL
    AND try_cast(${expression} AS ${c.type}) IS DISTINCT FROM ${field} LIMIT 1`)).length;
}
async function reconcileNumber(db, name, prior, latest) {
  const field=ident(name);
  const exact=exactType.test(prior.type) ? ['prior',prior] : ['latest',latest];
  if (await representable(db,...exact,`CAST(${field} AS DOUBLE)`)) return {type:'DOUBLE'};
  for (const scale of [0,3,6,9,12,15,18,24,28,34]) {
    const type=`DECIMAL(38,${scale})`;
    const expression=`try_cast(CAST(${field} AS VARCHAR) AS ${type})`;
    if (await representable(db,'prior',prior,expression) && await representable(db,'latest',latest,expression))
      return {type,expression};
  }
  // A 38-digit integer and a very small fraction may have no common DECIMAL.
  // Keep an exact canonical coefficient/exponent for row and key matching.
  return {type:'VARCHAR',expression:`comparison_number(CAST(${field} AS VARCHAR))`, exactText:true};
}
async function comparableViews(db, before, after, keys) {
  const schemas={};
  for (const [name, source] of [['prior', before], ['latest', after]]) {
    const columns = await loadRoundSource(db, name+'_raw', source);
    if (!keys.length || keys.some(key => !columns.some(c => c.name === key)))
      throw bad('두 원본에 모두 있는 행 키를 지정해 주세요.');
    schemas[name]=new Map(columns.map(c=>[c.name,c]));
    const projection = columns.map(c => normalizedRoundColumn(c.name,c.type)+' AS '+ident(c.name)).join(', ');
    await db.run(`CREATE TEMP VIEW ${name}_clean AS SELECT ${projection} FROM ${name}_raw`);
    const group = keys.map(ident).join(', ');
    const duplicates = await records(db, `SELECT * FROM ${name}_clean QUALIFY count(*) OVER (PARTITION BY ${group}) > 1 LIMIT 5`);
    if (duplicates.length) throw Object.assign(bad((name === 'prior' ? '이전' : '현재')+' 회차 원본에 중복 행 키가 있습니다.'), {
      duplicateRows:duplicates.map(row => ({key:Object.fromEntries(keys.map(k => [k,row[k]])),row})),
    });
  }
  // DuckDB chooses a common type for each pair. New non-key columns are NULL on the old side.
  // Structs built from these views have identical field order and types, including wide integers.
  const source = 'SELECT * FROM prior_clean UNION ALL BY NAME SELECT * FROM latest_clean';
  const columns = (await records(db,'DESCRIBE '+source)).map(c => ({name:c.column_name,type:c.column_type}));
  const incompatible=new Set();
  for (const c of columns) {
    const p=schemas.prior.get(c.name), n=schemas.latest.get(c.name);
    if (!p || !n || p.type===n.type) continue;
    if (numericType(p.type) && numericType(n.type)) {
      if (floatType.test(p.type)!==floatType.test(n.type)) {
        Object.assign(c,await reconcileNumber(db,c.name,p,n));
        if (c.exactText) incompatible.add(c.name);
      }
    } else if (![p.type,n.type].every(t=>t==='DATE'||t.startsWith('TIMESTAMP'))) incompatible.add(c.name);
  }
  if (columns.some(c=>c.exactText)) await db.run(`CREATE TEMP MACRO comparison_number(v) AS (
    SELECT CASE WHEN v IS NULL THEN NULL WHEN NOT regexp_full_match(lower(v),'[+-]?[0-9.]+(e[+-]?[0-9]+)?') THEN lower(v)
      WHEN digits='' THEN '0' ELSE (CASE WHEN starts_with(v,'-') THEN '-' ELSE '' END)||digits||'e'||
        CAST(power-frac+length(raw)-length(rtrim(raw,'0')) AS VARCHAR) END
    FROM (SELECT ltrim(rtrim(raw,'0'),'0') AS digits,raw,power,frac
      FROM (SELECT translate(mant,'+-.','') AS raw,length(split_part(mant,'.',2)) AS frac,power
        FROM (SELECT split_part(lower(v),'e',1) AS mant,coalesce(try_cast(split_part(lower(v),'e',2) AS INT),0) AS power))))`);
  for (const name of ['prior','latest']) {
    const fields = columns.map(c => {
      const value = schemas[name].has(c.name) ? c.expression ?? ident(c.name) : 'NULL';
      return `CAST(${value} AS ${c.type}) AS ${ident(c.name)}`;
    });
    await db.run(`CREATE TEMP VIEW ${name}_rows AS SELECT ${fields.join(', ')} FROM ${name}_clean`);
  }
  return {columns,incompatible};
}

function groupExpression(metric) {
  // Typed values have already been normalized. Lists preserve NULL and tuple boundaries.
  return '['+metric.groupBy.map(k => 'CAST(r.'+ident(k)+' AS VARCHAR)').join(',')+']::VARCHAR[]';
}

async function cacheMetric(db, metric, columns, position) {
  await db.run('INSERT INTO saved.definitions VALUES (?,?,?)',[metric.id,position,JSON.stringify(metric)]);
  const filter = metricFilterSql(metric.filters, columns, 'r');
  const group = groupExpression(metric);
  const aggregate = metricAggregateSql(metric, columns, 'r');
  const side = name => `SELECT ${group} AS g, ${aggregate.value} AS val,
    ${aggregate.denominator} AS den, ${aggregate.numerator} AS num FROM ${name}_rows AS r
    WHERE ${filter}${metric.groupBy.length ? ' GROUP BY 1' : ''}`;
  const val = alias => metric.kind === 'count' ? `coalesce(${alias}.val,0)` : alias+'.val';
  const num = alias => metric.kind === 'ratio' ? `coalesce(${alias}.num,0)` : 'NULL';
  await db.run(`INSERT INTO saved.metric_values
    WITH p AS (${side('prior')}), n AS (${side('latest')})
    SELECT ?,coalesce(p.g,n.g),${val('p')},${num('p')},coalesce(p.den,0),
       ${val('n')},${num('n')},coalesce(n.den,0),${val('n')}-${val('p')}
    FROM p FULL OUTER JOIN n ON p.g IS NOT DISTINCT FROM n.g`,[metric.id]);
  const numerator = metric.kind === 'ratio' ? 'coalesce(('+metricFilterSql(metric.numerator.filters, columns, 'r')+'),false)' : 'NULL::BOOLEAN';
  const affected = (field, old) => `SELECT d.seq, ${group} AS g, ${old} AS was_prior, ${numerator} AS qualified
    FROM saved.changes AS d, LATERAL (SELECT unnest(d.${field})) AS r
    WHERE d.${field} IS NOT NULL AND (${filter})`;
  await db.run(`INSERT INTO saved.affected
    WITH both_sides AS (${affected('prior_row','TRUE')} UNION ALL ${affected('latest_row','FALSE')})
    SELECT ?, g, seq, first(qualified) FILTER (WHERE was_prior), first(qualified) FILTER (WHERE NOT was_prior)
    FROM both_sides GROUP BY g,seq`,[metric.id]);
}

export async function materializeComparison(file, {before, after, keyColumns, metrics}) {
  const instance = await DuckDBInstance.create(':memory:', options);
  let db;
  try {
    db = await instance.connect();
    const {columns,incompatible} = await comparableViews(db,before,after,keyColumns);
    await db.run(`ATTACH ${literal(file)} AS saved`);
    await chmod(file,0o600);
    const on = keyColumns.map(k => `p.r.${ident(k)} IS NOT DISTINCT FROM n.r.${ident(k)}`).join(' AND ');
    const order = keyColumns.map(k => `coalesce(p.r.${ident(k)}, n.r.${ident(k)})`).join(', ');
    await db.run(`CREATE TABLE saved.changes AS SELECT row_number() OVER (ORDER BY ${order}) AS seq,
        CASE WHEN p.r IS NULL THEN 'added' WHEN n.r IS NULL THEN 'deleted' ELSE 'modified' END AS kind,
        p.r AS prior_row,n.r AS latest_row
      FROM (SELECT struct_pack(*COLUMNS(*)) AS r FROM prior_rows) p
      FULL OUTER JOIN (SELECT struct_pack(*COLUMNS(*)) AS r FROM latest_rows) n ON ${on}
      WHERE p.r IS DISTINCT FROM n.r`);
    await db.run('CREATE TABLE saved.summary AS SELECT kind,count(*) AS n FROM saved.changes GROUP BY kind');
    await db.run('CREATE TABLE saved.signature (keys VARCHAR, columns VARCHAR)');
    await db.run('INSERT INTO saved.signature VALUES (?,?)',[JSON.stringify(keyColumns), JSON.stringify(columns.map(c=>c.name))]);
    await db.run('CREATE TABLE saved.definitions (id VARCHAR, position INTEGER, body VARCHAR)');
    await db.run(`CREATE TABLE saved.metric_values (metric_id VARCHAR, grp VARCHAR[], prior_value VARCHAR, prior_num BIGINT, prior_den BIGINT,
      latest_value VARCHAR, latest_num BIGINT, latest_den BIGINT, difference VARCHAR)`);
    await db.run('CREATE TABLE saved.affected (metric_id VARCHAR, grp VARCHAR[], seq BIGINT, prior_num BOOLEAN, latest_num BOOLEAN)');
    await db.run('CREATE TABLE saved.metric_issues (metric_id VARCHAR, label VARCHAR, message VARCHAR)');
    for (const [position, metric] of metrics.entries()) {
      let definition;
      try {
        definition=normalizeMetric(metric,columns);
        const conflicts=referenced(definition).filter(k=>incompatible.has(k));
        if (conflicts.length) throw bad('두 회차에서 지표를 같은 자료형으로 계산할 수 없는 열: '+[...new Set(conflicts)].join(', '));
      } catch (error) {
        if (error.status!==422) throw error;
        await db.run('INSERT INTO saved.metric_issues VALUES (?,?,?)',[metric.id,metric.label,error.message]);
        continue;
      }
      await cacheMetric(db,definition,columns,position);
    }
    await db.run('DETACH saved');
  } finally { db?.closeSync(); instance.closeSync(); }
}

function coefficient(value) {
  const [mantissa,power='0'] = String(value).toLowerCase().split('e');
  const digits = mantissa.replace(/[-+.]/g,'').replace(/^0+/,'');
  if (!digits) return '0';
  const sig=digits.replace(/0+$/,'');
  return (mantissa.startsWith('-') ? '-' : '')+sig+'e'+
    (Number(power)-(mantissa.split('.')[1]?.length ?? 0)+digits.length-sig.length);
}
function numberOrExact(value) {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Number.isInteger(n) && !Number.isSafeInteger(n) ||
      coefficient(value)!==coefficient(n)) return String(value);
  return n;
}

function metricResult(row) {
  const def = JSON.parse(row.body);
  const side = prefix => ({value:numberOrExact(row[prefix+'_value']), numerator:numberOrExact(row[prefix+'_num']), denominator:Number(row[prefix+'_den'])});
  return {metricId:def.id,label:def.label,kind:def.kind,group:Object.fromEntries(def.groupBy.map((key,i)=>[key,row.grp[i]])),
    ...(def.kind === 'sum' ? {sumColumn:def.sumColumn} : {}),
    before:side('prior'),after:side('latest'),difference:numberOrExact(row.difference)};
}

function changeResult(row, keys, columns) {
  const before=row.prior_row, after=row.latest_row;
  return {key:Object.fromEntries(keys.map(k=>[k,(after ?? before)[k]])),kind:row.kind,
    changes:columns.filter(k=>!keys.includes(k) && (!before || !after || JSON.stringify(before[k]) !== JSON.stringify(after[k])))
      .map(column=>({column,before:before?.[column] ?? null,after:after?.[column] ?? null})),before,after,
    beforeNumerator:row.prior_num ?? null,afterNumerator:row.latest_num ?? null};
}

export async function readComparison(file, {metricOffset=0,offset=0,limit=50,metricId,group}={}) {
  if (![offset,metricOffset,limit].every(v=>Number.isSafeInteger(v) && v>=0) || limit<1 || limit>500) throw bad('목록 범위를 확인해 주세요.');
  const instance = await DuckDBInstance.create(file,{...options, access_mode:'READ_ONLY'});
  let db;
  try {
    db=await instance.connect();
    const summary={added:0,modified:0,deleted:0};
    for (const {kind,n} of await records(db,'SELECT * FROM summary')) summary[kind]=Number(n);
    const info=(await records(db,'SELECT * FROM signature'))[0];
    const metricTotal=Number((await records(db,'SELECT count(*) AS n FROM metric_values'))[0].n);
    const values=await records(db,`SELECT v.*,d.body FROM metric_values v JOIN definitions d ON d.id=v.metric_id
      ORDER BY d.position,v.grp LIMIT ? OFFSET ?`,[limit,metricOffset]);
    const metricIssues=(await records(db,'SELECT metric_id,label,message FROM metric_issues ORDER BY rowid'))
      .map(({metric_id,label,message})=>({metricId:metric_id,label,message}));
    let filters=[], numeratorFilters=[], rowTotal=summary.added+summary.modified+summary.deleted;
    let rows, chosenMetric;
    if (metricId) {
      const definition=(await records(db,'SELECT body FROM definitions WHERE id=?',[metricId]))[0];
      if (!definition) throw bad(metricIssues.find(issue=>issue.metricId===metricId)?.message ?? '저장된 지표를 찾을 수 없습니다.');
      const metric=JSON.parse(definition.body);
      if (metric.groupBy.some(k=>!group || !Object.hasOwn(group,k))) throw bad('지표의 그룹 값을 확인해 주세요.');
      filters=metric.filters; numeratorFilters=metric.numerator?.filters ?? [];
      const groupValues=metric.groupBy.map(k=>group[k]==null ? null : String(group[k]));
      const selection = 'FROM affected a WHERE a.metric_id=? AND a.grp IS NOT DISTINCT FROM ?::VARCHAR[]';
      const args=[metricId,listValue(groupValues)];
      // Set the list type explicitly for the ungrouped [] and NULL-only group.
      const count=await db.runAndReadAll('SELECT count(*) AS n '+selection,args,[VARCHAR,LIST(VARCHAR)]);
      rowTotal=Number(count.getRows()[0][0]);
      // The chosen group's own values, wherever it sits in the paged metric list.
      const chosen=(await db.runAndReadAll(`SELECT v.*,d.body FROM metric_values v JOIN definitions d ON d.id=v.metric_id
        WHERE v.metric_id=? AND v.grp IS NOT DISTINCT FROM ?::VARCHAR[]`,args,[VARCHAR,LIST(VARCHAR)])).getRowObjectsJson()[0];
      chosenMetric=chosen ? metricResult(chosen) : null;
      const reader=await db.runAndReadAll(`SELECT c.*,s.prior_num,s.latest_num FROM
        (SELECT a.seq,a.prior_num,a.latest_num ${selection} ORDER BY a.seq LIMIT ? OFFSET ?) s
        JOIN changes c ON c.seq=s.seq ORDER BY c.seq`,[...args,limit,offset],[VARCHAR,LIST(VARCHAR)]);
      rows=reader.getRowObjectsJson();
    } else rows=await records(db,'SELECT * FROM changes ORDER BY seq LIMIT ? OFFSET ?',[limit,offset]);
    const keys=JSON.parse(info.keys), columns=JSON.parse(info.columns);
    return {summary,metricTotal,metricIssues,metrics:values.map(metricResult),rowTotal,rows:rows.map(r=>changeResult(r,keys,columns)),filters,numeratorFilters,
      ...(metricId ? {metric:chosenMetric,keyColumns:keys} : {})};
  } finally {db?.closeSync();instance.closeSync();}
}
