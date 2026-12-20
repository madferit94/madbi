import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { chmodSync, existsSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import { DuckDBInstance, JsonDuckDBValueConverter, LIST, VARCHAR, listValue, StatementType } from '@duckdb/node-api';
import { chartNumber } from './result-chart-data.mjs';
import { isDistributionChart } from './chart-config.mjs';

// Runs agent-written analysis steps on one saved CSV, on this Mac only.
// SQL: a fresh in-memory DuckDB with the table loaded from memory and file /
// network access switched off before any agent code runs; only one SELECT
// per step. Python: an isolated interpreter (stdlib + numpy) under a sandbox
// with no network and no writes outside its temp folder.
export const MAX_ROWS = 1000;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const INTEGER = /^[+-]?\d{1,18}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const SCALAR_TYPE = /^(BOOLEAN|TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|REAL|DOUBLE|DECIMAL\(\d+,\d+\)|DATE|TIME|TIMESTAMP|TIMESTAMP WITH TIME ZONE|VARCHAR|UUID)$/;
// Common Korean spreadsheet forms: 12,000 · 1,234.5 · 2026.11.01(.) · 2026/1/5 (+ time).
const INTEGER_GROUPED = /^[+-]?\d{1,3}(?:,\d{3})+$/;
const NUMBER_GROUPED = /^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/;
const DATE_OTHER = /^\d{4}[./]\d{1,2}[./]\d{1,2}\.?$/;
const TIMESTAMP_OTHER = /^\d{4}[./-]\d{1,2}[./-]\d{1,2}\.?[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
// Typed column from text; separators are normalised only where the type needs it.
function castExpression(col, type) {
  const c = quote(col);
  if (type === 'BIGINT' || type === 'DOUBLE') return `TRY_CAST(REPLACE(${c}, ',', '') AS ${type}) AS ${c}`;
  if (type === 'DATE' || type === 'TIMESTAMP')
    return `TRY_CAST(regexp_replace(${c}, '^(\\d{4})[./-](\\d{1,2})[./-](\\d{1,2})\\.?', '\\1-\\2-\\3') AS ${type}) AS ${c}`;
  return type === 'VARCHAR' ? c : `TRY_CAST(${c} AS ${type}) AS ${c}`;
}
const quote = name => '"' + String(name).replaceAll('"', '""') + '"';

export function columnTypes(columns, rows) {
  return columns.map((_, i) => {
    let kind = null;
    for (const row of rows) {
      const value = String(row[i] ?? '').trim();
      if (!value) continue;
      if (/^[+-]?0\d/.test(value)) { kind = 'VARCHAR'; break; }   // 01234, 010…: a code — keep the zeros
      const next = INTEGER.test(value) || INTEGER_GROUPED.test(value) ? 'BIGINT' : NUMBER.test(value) || NUMBER_GROUPED.test(value) ? 'DOUBLE'
        : DATE.test(value) || DATE_OTHER.test(value) ? 'DATE' : TIMESTAMP.test(value) || TIMESTAMP_OTHER.test(value) ? 'TIMESTAMP' : 'VARCHAR';
      if (kind === null) kind = next;
      else if (kind !== next) {
        if (new Set([kind, next]).size === 2 && [kind, next].every(k => k === 'BIGINT' || k === 'DOUBLE')) kind = 'DOUBLE';
        else if ([kind, next].every(k => k === 'DATE' || k === 'TIMESTAMP')) kind = 'TIMESTAMP';
        else { kind = 'VARCHAR'; break; }
      }
    }
    return kind ?? 'VARCHAR';
  });
}

// Loads one CSV (in-memory rows or a kept file) as a typed table `name`.
// Large CSV: parsed once into a DuckDB file next to it (types sniffed over the
// whole file, 12,000-style text columns converted); later loads copy from that
// file in milliseconds instead of re-reading the CSV. Any cache problem falls
// back to reading the CSV directly.
const sqlText = text => "'" + String(text).replaceAll("'", "''") + "'";
async function groupedNumbersToNumbers(db, ref) {
  const text = (await db.runAndReadAll(`DESCRIBE ${ref}`)).getRowObjects()
    .filter(r => String(r.column_type) === 'VARCHAR').map(r => String(r.column_name)).slice(0, 100);
  if (!text.length) return;
  const num = "'^[+-]?(\\d{1,3}(,\\d{3})+|\\d+)(\\.\\d+)?$'";
  const probe = (await db.runAndReadAll('SELECT ' + text.map((c, i) => `bool_and(${quote(c)} IS NULL OR regexp_full_match(trim(${quote(c)}), ${num})) AND bool_or(contains(${quote(c)}, ',')) AS g${i}, bool_or(contains(${quote(c)}, '.')) AS d${i}`).join(', ') + ` FROM ${ref}`)).getRowsJson()[0];
  for (const [i, c] of text.entries()) if (probe[2 * i] === true) {
    const type = probe[2 * i + 1] ? 'DOUBLE' : 'BIGINT';
    await db.run(`ALTER TABLE ${ref} ALTER ${quote(c)} TYPE ${type} USING TRY_CAST(REPLACE(trim(${quote(c)}), ',', '') AS ${type})`);
  }
}
const building = new Map();
async function csvCache(file) {
  const cache = file.replace(/\.csv$/i, '') + '.duckdb';
  if (existsSync(cache) && statSync(cache).mtimeMs >= statSync(file).mtimeMs) return cache;
  if (!building.has(cache)) building.set(cache, (async () => {
    const temp = `${cache}.${process.pid}.${Date.now()}.tmp`;
    const instance = await DuckDBInstance.create(':memory:', { threads: '4', autoinstall_known_extensions: 'false', autoload_known_extensions: 'false', max_memory: '3GB' });
    const db = await instance.connect();
    try {
      await db.run(`ATTACH ${sqlText(temp)} AS w`);
      await db.run('CREATE TABLE w.data AS SELECT * FROM read_csv(?, header = true, sample_size = -1)', [file]);
      await groupedNumbersToNumbers(db, 'w.data');
      await db.run('DETACH w');
    } catch (error) { rmSync(temp, { force: true }); rmSync(temp + '.wal', { force: true }); throw error; }
    finally { db.closeSync(); instance.closeSync(); }
    chmodSync(temp, 0o600);   // same privacy as the CSV it came from
    renameSync(temp, cache);
    return cache;
  })().finally(() => building.delete(cache)));
  return building.get(cache);
}
async function loadCsvDirect(db, name, file) {
  await db.run(`CREATE TABLE ${name} AS SELECT * FROM read_csv(?, header = true, sample_size = -1)`, [file]);
  await groupedNumbersToNumbers(db, name);
}

async function loadNamed(db, name, table) {
  if (table.file) {
    let cached = false;
    try {
      const cache = await csvCache(table.file);
      await db.run(`ATTACH ${sqlText(cache)} AS cache_${name} (READ_ONLY)`);
      await db.run(`CREATE TABLE ${name} AS SELECT * FROM cache_${name}.data`);
      await db.run(`DETACH cache_${name}`);
      cached = true;
    } catch {
      try { await db.run(`DETACH DATABASE IF EXISTS cache_${name}`); } catch {}
      await db.run(`DROP TABLE IF EXISTS ${name}`);
    }
    if (!cached) await loadCsvDirect(db, name, table.file);
    return (await db.runAndReadAll(`DESCRIBE ${name}`)).getRowObjects().map(r => String(r.column_type));
  }
  const { columns, rows } = table;
  if (new Set(columns).size !== columns.length) throw Object.assign(Error('열 이름이 중복된 표는 분석할 수 없습니다.'), { user: true });
  const types = columnTypes(columns, rows);
  const raw = columns.map((col, i) => `row_data[${i + 1}] AS ${quote(col)}`).join(', ');
  await db.run(`CREATE TABLE ${name}_raw AS SELECT ${raw} FROM UNNEST(?) AS csv(row_data)`,
    [listValue(rows.map(row => listValue(columns.map((_, i) => { const v = String(row[i] ?? '').trim(); return v === '' ? null : v; }))))],
    [LIST(LIST(VARCHAR))]);
  const typed = columns.map((col, i) => castExpression(col, types[i])).join(', ');
  await db.run(`CREATE TABLE ${name} AS SELECT ${typed} FROM ${name}_raw`);
  await db.run(`DROP TABLE ${name}_raw`);
  return types;
}

// Round inspection and comparison must never populate the parent's CSV cache.
export async function loadRoundSource(db, name, table) {
  if (!/^[a-z_]+$/.test(name)) throw Error('Invalid internal table name.');
  if (table.file) await loadCsvDirect(db, name, table.file);
  else await loadNamed(db, name, table);
  return (await db.runAndReadAll(`DESCRIBE ${name}`)).getRowObjects()
    .map(c => ({name:String(c.column_name), type:String(c.column_type)}));
}

export function normalizedRoundColumn(name, type) {
  const field = quote(name);
  return type === 'VARCHAR' ? `nullif(regexp_replace(${field}, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '')` : field;
}

// Read the same typed data the cells use, without creating a cache next to the parent's CSV.
export async function inspectRoundTable(table, keyColumns = [], previous = []) {
  const instance = await DuckDBInstance.create(':memory:', { threads: '2', autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false', max_memory: '3GB' });
  let db;
  try {
    db = await instance.connect();
    const columns = await loadRoundSource(db, 'data', table);
    const oldTypes = new Map(previous.map(c => [c.name, c.type]));
    const expressions = columns.map(({ name, type }) => {
      const field = quote(name), old = oldTypes.get(name);
      const example = `first(${field}) FILTER (WHERE ${field} IS NOT NULL)`;
      if (old === type || !SCALAR_TYPE.test(old ?? '')) return example;
      // Prefer a value that explains the change (e.g. 'unknown' after numeric rows).
      const changed = `first(${field}) FILTER (WHERE ${field} IS NOT NULL AND try_cast(${field} AS ${old}) IS NULL)`;
      return `coalesce(${changed}, ${example})`;
    });
    const samples = (await db.runAndReadAll(`SELECT ${expressions.join(', ')} FROM data`)).getRowsJson()[0];
    columns.forEach((column, i) => { column.example = samples[i] == null ? null : String(samples[i]).slice(0, 256); });
    const duplicateRows = [];
    if (keyColumns.length && keyColumns.every(k => columns.some(c => c.name === k))) {
      const keys = keyColumns.map(k => normalizedRoundColumn(k, columns.find(c => c.name === k).type)).join(', ');
      const result = await db.runAndReadAll(`SELECT * FROM data QUALIFY COUNT(*) OVER (PARTITION BY ${keys}) > 1 LIMIT 5`);
      for (const values of result.getRowsJson()) {
        const row = Object.fromEntries(columns.map((c, i) => [c.name, values[i]]));
        duplicateRows.push({ key: Object.fromEntries(keyColumns.map(k => [k, row[k]])), row });
      }
    }
    return { columns, duplicateRows };
  } finally { db?.closeSync(); instance.closeSync(); }
}

// `data` plus any extra tables the user attached (alias → table); file and
// network access are switched off before agent code runs.
export const TABLE_ALIAS = /^t_[a-z0-9_]{1,30}$/;
// [{column, values:[text|null]}] → a WHERE condition. Values are compared as text, the way the choice list shows them.
export function filterSql(filters) {
  return filters.map(f => {
    const texts = f.values.filter(v => v !== null), column = quote(f.column);
    return '(' + [texts.length ? `CAST(${column} AS VARCHAR) IN (${texts.map(sqlText).join(',')})` : null,
      f.values.includes(null) ? `${column} IS NULL` : null].filter(Boolean).join(' OR ') + ')';
  }).join(' AND ');
}
// The values of one source column with their row counts, most frequent first (for a filter's choice list).
export async function distinctValues(table, column, limit = 200) {
  const { instance, db } = await openTable({ ...table, filters: undefined });
  try {
    const rows = (await db.runAndReadAll(`SELECT CAST(${quote(column)} AS VARCHAR) AS v, COUNT(*) AS n FROM data GROUP BY 1 ORDER BY n DESC, v LIMIT ${Number(limit) + 1}`)).getRowsJson();
    const type = String((await db.runAndReadAll('DESCRIBE data')).getRowObjects().find(r => String(r.column_name) === column)?.column_type ?? '');
    const numeric = NUMERIC_TYPE.test(type);
    let min = null, max = null;
    if (numeric) { const [lo, hi] = (await db.runAndReadAll(`SELECT CAST(MIN(${quote(column)}) AS DOUBLE), CAST(MAX(${quote(column)}) AS DOUBLE) FROM data`)).getRowsJson()[0]; min = lo === null ? null : Number(lo); max = hi === null ? null : Number(hi); }
    return { values: rows.slice(0, limit).map(([value, count]) => ({ value, count: Number(count) })), more: rows.length > limit, type, numeric, min, max };
  } finally { db.closeSync(); instance.closeSync(); }
}
async function openTable(table, extras = []) {
  const instance = await DuckDBInstance.create(':memory:', { threads: '4', autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false', max_memory: '3GB' });
  const db = await instance.connect();
  const types = await loadNamed(db, 'data', table);
  // Source filters chosen by the user (dashboard filter): cells see only the matching rows as `data`.
  if (table.filters?.length) {
    await db.run('ALTER TABLE data RENAME TO data_all');
    await db.run('CREATE VIEW data AS SELECT * FROM data_all WHERE ' + filterSql(table.filters));
  }
  for (const extra of extras) {
    if (!TABLE_ALIAS.test(extra.alias)) throw Object.assign(Error('추가 표 이름이 올바르지 않습니다.'), { user: true });
    await loadNamed(db, extra.alias, extra.table);
  }
  await db.run("SET enable_external_access = false");
  await db.run("SET lock_configuration = true");
  return { instance, db, types };
}

const jsonValue = value => typeof value === 'bigint' ? (Number.isSafeInteger(Number(value)) ? Number(value) : String(value)) : value;
// DuckDB's JSON form writes wide integers/decimals as text: make them numbers,
// except integers beyond 2^53 (IDs), which stay text so no digit is lost.
const asNumber = text => { const n = Number(text); return /^-?\d+$/.test(text) && !Number.isSafeInteger(n) ? text : n; };
const NUMERIC_TYPE = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL)/;
function readResult(reader, limit = MAX_ROWS) {
  const columns = reader.columnNames();
  // DuckDB's JSON form writes wide integers and decimals as text; numbers are numbers here.
  const numeric = reader.columnTypes().map(type => NUMERIC_TYPE.test(String(type)));
  const rows = reader.getRowsJson().slice(0, limit).map(row => row.map((v, i) =>
    numeric[i] && typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? asNumber(v) : jsonValue(v)));
  // Column types travel with the result so the next step / cell gets the same types back.
  return { columns, rows, truncated: reader.currentRowCount > limit, types: reader.columnTypes().map(t => String(t)) };
}

async function selectOnly(db, sql) {
  const statements = await db.extractStatements(sql);
  if (statements.count !== 1) throw Object.assign(Error('SQL 단계에는 SELECT 문 하나만 쓸 수 있습니다.'), { user: true });
  const prepared = await statements.prepare(0);
  if (prepared.statementType !== StatementType.SELECT) throw Object.assign(Error('SQL 단계는 SELECT(또는 WITH … SELECT)만 실행합니다.'), { user: true });
  return prepared;
}

// Schema and a few rows for the agent's prompt.
export async function describeTable(table) {
  const { instance, db, types } = await openTable(table);
  try {
    const stats = await db.runAndReadAll('SELECT COUNT(*) AS n FROM data');
    const names = table.file ? (await db.runAndReadAll('SELECT * FROM data LIMIT 0')).columnNames() : table.columns;
    // Wide tables: fewer sample rows so the agent prompt stays small.
    const take = names.length > 200 ? 2 : names.length > 60 ? 4 : 12;
    const sample = await db.runAndReadUntil(`SELECT * FROM data LIMIT ${take}`, take);
    // Missing values per column, so the agent plans how to treat blanks.
    const nulls = names.length ? (await db.runAndReadAll('SELECT ' + names.map(n => `COUNT(*) - COUNT(${quote(n)})`).join(', ') + ' FROM data'))
      .getRowsJson()[0].map(Number) : [];
    // Category columns: the actual values (≤ 12), so filters use the real spelling.
    const text = names.map((n, i) => [n, i]).filter(([, i]) => String(types[i]) === 'VARCHAR').slice(0, 30);
    // No prototype: a column may be called constructor, toString … and must not pick up Object's own members.
    const values = Object.create(null);
    if (text.length) {
      const counts = (await db.runAndReadAll('SELECT ' + text.map(([n]) => `COUNT(DISTINCT ${quote(n)})`).join(', ') + ' FROM data')).getRowsJson()[0].map(Number);
      for (const [k, [n]] of text.entries()) if (counts[k] > 0 && counts[k] <= 12)
        values[n] = (await db.runAndReadAll(`SELECT DISTINCT ${quote(n)} FROM data WHERE ${quote(n)} IS NOT NULL ORDER BY 1 LIMIT 12`)).getRowsJson().map(r => String(r[0]).slice(0, 120));
    }
    return { rowCount: Number(stats.getRowsJson()[0][0]),
      columns: names.map((name, i) => ({ name, type: types[i], nulls: nulls[i] || 0, ...(values[name] ? { values: values[name] } : {}) })),
      sample: readResult(sample) };
  } finally { db.closeSync(); instance.closeSync(); }
}

// Per-column summary (DuckDB SUMMARIZE): type, missing %, distinct (approx), range, mean, quartiles.
export async function profileTable(table) {
  const { instance, db } = await openTable(table);
  try {
    const r = await db.runAndReadAll('SUMMARIZE data');
    const names = r.columnNames(); const rows = r.getRowsJson();
    const pick = (row, key) => { const v = row[names.indexOf(key)]; return v === null || v === undefined ? null : jsonValue(v); };
    const num = v => v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
    return rows.map(row => { const type = String(pick(row, 'column_type')), isNum = NUMERIC_TYPE.test(type);
      return { name: pick(row, 'column_name'), type,
      min: isNum ? num(pick(row, 'min')) : pick(row, 'min'), max: isNum ? num(pick(row, 'max')) : pick(row, 'max'), distinct: num(pick(row, 'approx_unique')),
      mean: num(pick(row, 'avg')), std: num(pick(row, 'std')), q50: num(pick(row, 'q50')),
      count: num(pick(row, 'count')), nullPct: num(pick(row, 'null_percentage')) }; });
  } finally { db.closeSync(); instance.closeSync(); }
}

function withTimeout(db, promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => {
    try { db.interrupt(); } catch {}
    reject(Object.assign(Error(`${ms / 1000}초 안에 끝나지 않아 중단했습니다.`), { user: true }));
  }, ms); })]).finally(() => clearTimeout(timer));
}

const PYTHON_RUNNER = `
import json, sys, math
payload = json.load(sys.stdin)
columns = payload["columns"]; data = [dict(zip(columns, r)) for r in payload["rows"]]
rows = data
try:
    import numpy as np
except Exception:
    np = None
try:
    import pandas as pd
    df = pd.DataFrame(payload["rows"], columns=columns)
except Exception:
    pd = None; df = None
params = payload.get("params") or {}
class MissingCell(KeyError):
    def __str__(self): return str(self.args[0])
class _Cells(dict):
    # A referenced cell without a result (failed or deleted). Still a KeyError, so
    # "except KeyError" in the user's code works; uncaught, it becomes a plain message below.
    def __missing__(self, key):
        raise MissingCell(f"{key} 셀의 결과가 없습니다(그 셀이 실행에 실패했다면 먼저 그 셀을 고치고, 지웠다면 코드의 셀 번호를 고쳐 주세요).")
cells = _Cells({k: [dict(zip(v["columns"], r)) for r in v["rows"]] for k, v in (payload.get("cells") or {}).items()})
scope = {"columns": columns, "rows": rows, "data": data, "np": np, "pd": pd, "df": df, "math": math, "params": params, "cells": cells, "result": None}
try:
    exec(compile(payload["code"], "<analysis-step>", "exec"), scope)
except MissingCell as error:
    raise SystemExit(str(error))
except AttributeError as error:
    # data/rows are lists of row dicts; the DataFrame is df (a common slip when coming from SQL's "data").
    if "'list' object has no attribute" in str(error):
        raise SystemExit(f"AttributeError: {error}\\n힌트: Python 단계에서 원본 DataFrame은 df입니다(data·rows는 행 dict 목록). 예: result = df.groupby(...).sum().reset_index()")
    raise
result = scope.get("result")
if pd is not None and isinstance(result, pd.Series):
    result = result.reset_index()
if pd is not None and isinstance(result, pd.DataFrame):
    frame = result.reset_index() if not isinstance(result.index, pd.RangeIndex) else result
    result = {"columns": [str(c) for c in frame.columns], "rows": frame.astype(object).where(frame.notna(), None).values.tolist()}
def clean(v):
    if v is None or isinstance(v, (str, bool, int)): return v
    if isinstance(v, float): return v if math.isfinite(v) else None
    try:
        import numpy as _np
        if isinstance(v, _np.generic): return clean(v.item())
    except Exception: pass
    return str(v)
if isinstance(result, dict) and "columns" in result and "rows" in result:
    cols = [str(c) for c in result["columns"]]; out = [[clean(x) for x in r] for r in result["rows"]]
elif isinstance(result, list) and (not result or isinstance(result[0], dict)):
    cols = list(result[0].keys()) if result else []
    out = [[clean(r.get(c)) for c in cols] for r in result]
else:
    raise SystemExit("result 변수에 표(행 dict 목록 또는 {'columns','rows'})를 넣어 주세요.")
limit = int(payload.get("limit") or ${MAX_ROWS})
budget = int(payload.get("spread") or 0)
if budget: limit = max(int(payload.get("floor") or ${MAX_ROWS}), min(limit, budget // max(1, len(cols))))
spread = bool(budget) and len(out) > limit
def _spots(n, k, jitter):
    # One row in each of k equal stretches of n rows (see evenSpots); with jitter the place inside a stretch varies.
    at, prev = [], -1
    for i in range(k):
        p = math.floor((i + (((i + 1) * 2654435761) & 0xFFFFFFFF) / 4294967296) * n / k) if jitter else i * n // k
        prev = max(prev + 1, min(n - k + i, p)); at.append(prev)
    return at
rows = [out[i] for i in _spots(len(out), limit, bool(payload.get("jitter")))] if spread else out[:limit]
extra = {}
dist = payload.get("dist") or {}
if spread and dist.get("value") in cols and (not dist.get("group") or dist.get("group") in cols):
    # As for SQL: within each group, rows spread through the group's rows sorted by the charted value (see spreadSorted).
    def num(v):
        if isinstance(v, bool) or not isinstance(v, (int, float, str)): return None
        try: f = float(v) if not isinstance(v, str) or v.strip() else None
        except ValueError: return None
        return f if f is not None and math.isfinite(f) else None
    def spots(n, k):
        return set() if k <= 0 else {(n - 1) // 2} if k == 1 else {int(j * (n - 1) / (k - 1) + 0.5) for j in range(k)}
    vi = cols.index(dist["value"]); gi = cols.index(dist["group"]) if dist.get("group") else -1
    groups = {}
    for i, r in enumerate(out):
        groups.setdefault(r[gi] if gi >= 0 else None, ([], []))[num(r[vi]) is None].append(i)
    if len(groups) <= 500:
        # The same plan as planSpread: blanks keep their share, each group a floor of its values, the rest by size.
        budget = limit; plan = {}
        for key, (vals, blanks) in groups.items():
            kb = min(len(blanks), int(limit * len(blanks) / len(out) + 0.5)); budget -= kb; plan[key] = [0, kb]
        valued = [key for key, (vals, blanks) in groups.items() if vals]
        floor = max(0, budget) // (2 * max(1, len(valued)))
        for key in valued: plan[key][0] = min(len(groups[key][0]), floor)
        rest = sum(len(groups[key][0]) - plan[key][0] for key in valued)
        left = max(0, budget - sum(plan[key][0] for key in valued))
        rows = []
        for key, (vals, blanks) in groups.items():
            vals.sort(key=lambda i: (num(out[i][vi]), i))
            m = len(vals)
            take = spots(m, m if m <= 5 else min(m, max(2, plan[key][0] + (int(left * (m - plan[key][0]) / rest + 0.5) if rest else 0))))
            rows += [out[i] for p, i in enumerate(vals) if p in take]
            take = spots(len(blanks), plan[key][1])
            rows += [out[i] for p, i in enumerate(blanks) if p in take]
        extra["spreadBy"] = {"value": dist["value"], "group": dist.get("group") or None, "groups": [[k, len(v) + len(b), len(b)] for k, (v, b) in groups.items()]}
print(json.dumps({"columns": cols, "rows": rows, "truncated": len(out) > limit, "sampled": spread, "total": len(out), **extra}, ensure_ascii=False, allow_nan=False))
`;

// Analysis Python: its own environment with pandas (release/analysis-python);
// the Timestral environment is left untouched. Falls back to it if missing.
function pythonFor() {
  const own = process.env.MADBI_ANALYSIS_PYTHON || path.resolve('../analysis-python/bin/python');
  if (existsSync(own)) return own;
  const root = process.env.MADBI_ENGINE_ROOT || path.resolve('../../mad-bi');
  return path.join(root, 'forecast_v1/.local/venv/bin/python');
}

async function runPython(table, code, extra = {}) {
  const payload = JSON.stringify({ columns: table.columns, rows: table.rows, code, params: extra.params ?? {}, cells: extra.cells ?? {}, limit: extra.limit ?? MAX_ROWS, spread: extra.spread || 0, floor: extra.floor ?? MAX_ROWS, dist: extra.dist ?? null, jitter: extra.jitter === true });
  // The bridge accepts up to 50 MB per Python step; say so plainly instead of a format error.
  const request = JSON.stringify({ interpreter: pythonFor(), runner: PYTHON_RUNNER, payload });
  if (Buffer.byteLength(request) > 58_000_000)
    throw Object.assign(Error(`Python 단계로 넘길 표가 너무 큽니다(약 ${Math.round(Buffer.byteLength(request) / 1e6)}MB, ${table.rows.length.toLocaleString('ko-KR')}행). 앞 SQL 단계에서 필요한 열·행만 남기거나 먼저 집계하세요.`), { user: true });
  if (process.env.MADBI_BRIDGE_PORT) {
    const { callBridge } = await import('./agent-bridge.server.mjs');
    const response = await callBridge('/python', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: request, signal: AbortSignal.timeout(60000) }).catch(() => null);
    const out = await response?.json().catch(() => null);
    if (!out) throw Object.assign(Error('Python 실행 통로에 연결하지 못했습니다.'), { user: true, infrastructure: true });
    if (!out.ok) throw Object.assign(Error(out.killed ? '30초 안에 끝나지 않아 중단했습니다.'
      : String(out.stderr ?? out.error ?? '').trim().split('\n').slice(-4).join('\n') || 'Python 단계 실패'),
      { user: true, infrastructure: !response.ok || /^sandbox-exec:/m.test(String(out.stderr ?? '')) });
    try { return JSON.parse(out.stdout); } catch { throw Object.assign(Error('Python 결과를 읽을 수 없습니다.'), { user: true }); }
  }
  return runPythonHere(payload);
}

function runPythonHere(payload) {
  // Same rules as the bridge: no network, writes only in a fresh temp folder,
  // and no reading files in the user's home except the Python environment.
  const tmp = realpathSync(mkdtempSync(path.join(path.resolve(process.env.TMPDIR || '/tmp'), 'madbi-py-')));
  const interpreter = pythonFor();
  const env = path.dirname(path.dirname(realpathSync(interpreter))), venv = path.dirname(path.dirname(interpreter));
  const q = p => JSON.stringify(p);
  const profile = '(version 1)(allow default)(deny network*)(deny file-write*)' +
    `(allow file-write* (subpath ${q(tmp)}) (literal "/dev/null"))` +
    `(deny file-read-data (subpath ${q(realpathSync(os.homedir()))}) (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))` +
    `(allow file-read-data (subpath ${q(realpathSync(venv))}) (subpath ${q(env)}) (subpath ${q(tmp)}))`;
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/sandbox-exec', ['-p', profile, interpreter, '-I', '-B', '-c', PYTHON_RUNNER],
      { cwd: tmp, env: { PATH: '/usr/bin:/bin', TMPDIR: tmp + '/', HOME: tmp }, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 80 * 1024 * 1024 },
      (error, stdout, stderr) => {
        rmSync(tmp, { recursive: true, force: true });
        if (error) {
          const message = String(stderr || error.message).trim().split('\n').slice(-4).join('\n');
          return reject(Object.assign(Error(error.killed ? '30초 안에 끝나지 않아 중단했습니다.' : message || 'Python 단계 실패'),
            { user: true, infrastructure: error.code === 'ENOENT' || /^sandbox-exec:/m.test(message) }));
        }
        try { resolve(JSON.parse(stdout)); } catch { reject(Object.assign(Error('Python 결과를 읽을 수 없습니다.'), { user: true })); }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(payload);
  });
}

// Each step reads the previous step's table: SQL as `prev` (the first step
// as `data`), Python as `rows`/`columns`.
// Parameters: {{name}} in SQL becomes a safely quoted literal; Python gets a
// `params` dict. Other cells' saved results are tables cell_01, cell_02 … (SQL)
// and the `cells` dict (Python).
export const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
export function literal(param) {
  if (param.type === 'number') {
    if (!/^-?\d+(?:\.\d+)?$/.test(String(param.value).trim())) throw Object.assign(Error(`파라미터 ${param.name}는 숫자여야 합니다.`), { user: true });
    return String(param.value).trim();
  }
  if (param.type === 'date') {
    const text = String(param.value).trim(), [y, m, d] = text.split('-').map(Number), day = new Date(Date.UTC(y, m - 1, d));
    // Format and a real calendar day (2026-13-01 or 2026-02-30 would otherwise reach DuckDB as an English error).
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d)
      throw Object.assign(Error(`파라미터 ${param.name}는 실제 있는 YYYY-MM-DD 날짜여야 합니다(지금 값: ${text || '빈 값'}).`), { user: true });
    return `DATE '${String(param.value).trim()}'`;
  }
  return "'" + String(param.value).replaceAll("'", "''") + "'";
}
export function substitute(code, params = []) {
  return code.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_, name) => {
    const param = params.find(p => p.name === name);
    if (!param) throw Object.assign(Error(`정의되지 않은 파라미터 {{${name}}}를 썼습니다.`), { user: true });
    return literal(param);
  });
}
const CELL_REF = /\bcell_(\d{2})\b/g;
// Total rows of a SELECT whose shown result was cut; null if it cannot be counted.
// The prepared statement itself is streamed and its chunk sizes summed, so DuckDB's
// own parser decides what the query is (no rewriting of the SQL text, which could
// misread comments or strings and count a different query).
async function countRows(db, sql) {
  try {
    const prepared = await selectOnly(db, sql);
    return await withTimeout(db, (async () => {
      const result = await prepared.stream();
      let total = 0;
      for (let chunk = await result.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await result.fetchChunk()) total += chunk.rowCount;
      return total;
    })(), 20000);
  } catch { return null; }
}

// Steps hand their whole result (up to PASS_LIMIT rows) to the next step; only
// the last step's result is cut to finalLimit for display. A step that would
// pass more than PASS_LIMIT rows stops with a message instead of silently
// handing over a partial table.
export const PASS_LIMIT = 300_000;
// A box plot or histogram is drawn from the rows themselves: its last step keeps up to DIST_LIMIT rows, and a longer
// result keeps rows evenly spaced through the whole result (the first rows alone are often one month or one group).
// A wide result keeps fewer rows (about DIST_VALUES values in all, never fewer rows than other cells), since every
// row is saved with the cell and sent to the page.
export const DIST_LIMIT = 20_000;
const DIST_VALUES = 100_000;
const distRows = (columns, floor) => Math.max(floor, Math.min(DIST_LIMIT, Math.floor(DIST_VALUES / Math.max(1, columns))));
const pickRows = (rows, keep) => Array.from({ length: keep }, (_, i) => rows[Math.floor(i * rows.length / keep)]);
// Positions of `limit` rows spread through `total`: one in each of `limit` equal stretches (the first row of each). With
// jitter the place inside each stretch varies, fixed per position, so a result whose rows take turns (sensor A, B, A, B …)
// keeps both instead of landing on every other row, i.e. on one of them only.
function evenSpots(total, limit, jitter = false) {
  const at = []; let prev = -1;
  for (let i = 0; i < limit; i++) {
    const p = Math.floor((i + (jitter ? (Math.imul(i + 1, 2654435761) >>> 0) / 4294967296 : 0)) * total / limit);
    prev = Math.max(prev + 1, Math.min(total - limit + i, p)); at.push(prev);
  }
  return at;
}
// Rows evenly spaced through a SQL result of `total` rows, read chunk by chunk so a long, wide result is never held whole.
async function spreadSql(db, sql, limit, total, jitter = false) {
  const prepared = await selectOnly(db, sql);
  return await withTimeout(db, (async () => {
    const result = await prepared.stream();
    const types = result.columnTypes(), numeric = types.map(type => NUMERIC_TYPE.test(String(type)));
    const spotsAt = evenSpots(total, limit, jitter), rows = [], at = i => spotsAt[i];
    let seen = 0;
    try {
      for (let chunk = await result.fetchChunk(); chunk && chunk.rowCount > 0 && rows.length < limit; chunk = await result.fetchChunk()) {
        while (rows.length < limit && at(rows.length) < seen + chunk.rowCount)
          rows.push(chunk.convertRowValues(at(rows.length) - seen, JsonDuckDBValueConverter).map((v, i) =>
            numeric[i] && typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? asNumber(v) : jsonValue(v)));
        seen += chunk.rowCount;
      }
    } finally { result.closeSync(); }   // stopped before the end, it would block the connection
    return { columns: result.columnNames(), rows, truncated: true, sampled: true, total, types: types.map(t => String(t)) };
  })(), 20000);
}
// For a box plot or histogram the rows kept follow the charted value: within each group (in the order the groups first
// appear) they are spread through the group's rows sorted by value, smallest and largest included, and a group of up to
// five values keeps them all. Quartiles and the shape stay close to the whole result's, and each group's exact row and
// blank counts travel with the result (spreadBy: { value, group, groups: [[key, rows, blanks], …] }).
const SPREAD_GROUPS = 500;
const toCell = (v, numeric) => numeric && typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? asNumber(v) : jsonValue(v);
const spreadSpec = chart => chart && typeof chart === 'object' && chart.y?.[0] ? { value: chart.y[0], group: chart.type === 'box' && chart.x ? chart.x : null } : null;
const spots = (n, k) => new Set(k <= 0 ? [] : k === 1 ? [Math.floor((n - 1) / 2)] : Array.from({ length: k }, (_, j) => Math.round(j * (n - 1) / (k - 1))));
// Blank rows keep their share; every group keeps at least min(its values, half the rest / groups) of its values, so a
// small group's quartiles come from enough of its own rows (3 picks would make them the minimum, middle and maximum);
// what is left is shared out by size.
function planSpread(sizes, keep) {
  const all = [...sizes.values()], total = all.reduce((n, s) => n + s.rows, 0);
  let budget = keep;
  for (const s of all) { s.blankPick = Math.min(s.blanks, Math.round(keep * s.blanks / total)); budget -= s.blankPick; s.valuePick = 0; }
  const valued = all.filter(s => s.rows > s.blanks), floor = Math.floor(Math.max(0, budget) / (2 * Math.max(1, valued.length)));
  for (const s of valued) s.valuePick = Math.min(s.rows - s.blanks, floor);
  const rest = valued.reduce((n, s) => n + s.rows - s.blanks - s.valuePick, 0);
  const left = Math.max(0, budget - valued.reduce((n, s) => n + s.valuePick, 0));
  for (const s of all) {
    const values = s.rows - s.blanks;
    s.valueSpots = spots(values, values <= 5 ? values : Math.min(values, Math.max(2, s.valuePick + (rest ? Math.round(left * (values - s.valuePick) / rest) : 0))));
    s.blankSpots = spots(s.blanks, s.blankPick);
    s.seenValues = 0; s.seenBlanks = 0; s.picked = [];
  }
}
const takeSpread = (s, blank) => blank ? s.blankSpots.has(s.seenBlanks++) : s.valueSpots.has(s.seenValues++);
const spreadResult = (sizes, spec) => ({ rows: [...sizes.values()].flatMap(s => s.picked),
  spreadBy: { ...spec, groups: [...sizes].map(([key, s]) => [key, s.rows, s.blanks]) } });
function pickSpread(rows, keep, gi, vi, spec) {
  const sizes = new Map(), number = rows.map(row => chartNumber(row[vi]));
  for (const [i, row] of rows.entries()) {
    const key = gi < 0 ? null : row[gi];
    let s = sizes.get(key);
    if (!s) { if (sizes.size >= SPREAD_GROUPS) return null; sizes.set(key, s = { rows: 0, blanks: 0, order: [] }); }
    s.rows++; if (number[i] === null) s.blanks++; s.order.push(i);
  }
  planSpread(sizes, keep);
  for (const s of sizes.values()) {
    s.order.sort((a, b) => (number[a] ?? Infinity) - (number[b] ?? Infinity) || a - b);
    for (const i of s.order) if (takeSpread(s, number[i] === null)) s.picked.push(rows[i]);
  }
  return spreadResult(sizes, spec);
}
// The same picks from a SQL result too long to hold: one pass counts each group's rows and blanks, a second reads the rows
// ordered by the value and keeps the planned ones. null when it cannot (too many groups, a column renamed by the wrapper, …).
async function spreadSorted(db, sql, keep, gi, vi, spec) {
  return await withTimeout(db, (async () => {
    const first = await (await selectOnly(db, sql)).stream();
    const columns = first.columnNames(), types = first.columnTypes().map(t => String(t)), numeric = types.map(t => NUMERIC_TYPE.test(t));
    // A streaming result left unread blocks the connection (DuckDB 2.0): each pass closes its own, read to the end or not.
    const read = async (result, each) => {
      try {
        for (let chunk = await result.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await result.fetchChunk()) {
          const keys = gi < 0 ? null : chunk.convertColumnValues(gi, JsonDuckDBValueConverter), values = chunk.convertColumnValues(vi, JsonDuckDBValueConverter);
          for (let r = 0; r < chunk.rowCount; r++) if (each(keys ? toCell(keys[r], numeric[gi]) : null, chartNumber(values[r]) === null, chunk, r) === false) return false;
        }
        return true;
      } finally { result.closeSync(); }
    };
    const sizes = new Map();
    const counted = await read(first, (key, blank) => {
      let s = sizes.get(key);
      if (!s) { if (sizes.size >= SPREAD_GROUPS) return false; sizes.set(key, s = { rows: 0, blanks: 0 }); }
      s.rows++; if (blank) s.blanks++;
    });
    if (!counted) return null;
    planSpread(sizes, keep);
    const name = '"' + columns[vi].replaceAll('"', '""') + '"';
    const second = await (await selectOnly(db, `SELECT * FROM (\n${sql.replace(/;\s*$/, '')}\n) AS madbi_spread ORDER BY TRY_CAST(${name} AS DOUBLE) NULLS LAST`)).stream();
    if (second.columnNames().join('\u0001') !== columns.join('\u0001')) { second.closeSync(); return null; }
    await read(second, (key, blank, chunk, r) => {
      const s = sizes.get(key);
      if (s && takeSpread(s, blank)) s.picked.push(chunk.convertRowValues(r, JsonDuckDBValueConverter).map((v, i) => toCell(v, numeric[i])));
    });
    const total = [...sizes.values()].reduce((n, s) => n + s.rows, 0);
    return { columns, ...spreadResult(sizes, spec), truncated: true, sampled: true, total, types };
  })(), 20000);
}
// A chart drawn as points or a line, whose cut result keeps rows spread through the whole result instead of its first rows
// (a result in date order would otherwise show only its first weeks): 'jitter' for a scatter plot (picks vary inside each
// stretch, so rows that take turns, A, B, A, B, all stay), 'step' for a line or area chart without a series column (every
// n-th row, so the line keeps an even step). A line with a series column keeps its first rows: picking rows there would
// leave each time with only some of its series.
export const rowSpread = chart => chart?.type === 'scatter' ? 'jitter' : (chart?.type === 'line' || chart?.type === 'area') && !chart.series ? 'step' : null;
// chart: the cell's chart. A box plot or histogram keeps the rows a distribution needs (distribution, see spreadSpec);
// points and lines see rowSpread.
export async function runSteps(table, steps, { params = [], cells = {}, extras = [], finalLimit = MAX_ROWS, failOnSystemError = false, distribution = false, chart = null } = {}) {
  if (chart) distribution = isDistributionChart(chart.type) && chart;
  const even = rowSpread(chart);
  const outputs = [];
  let current = null;
  const { instance, db } = await openTable(table, extras);
  const loaded = new Set();
  // A saved cell result keeps only its first rows; when a step uses a cell whose
  // result was cut, that cell is computed again in full (it sees only the
  // cells before it, so this cannot loop).
  const full = {};
  const cellResult = async name => {
    const saved = cells[name];
    if (!saved) throw Object.assign(Error(`${name}가 가리키는 셀의 결과가 없습니다(그 셀이 실행에 실패했다면 먼저 그 셀을 고치고, 지웠다면 코드의 셀 번호를 고쳐 주세요).`), { user: true });
    if (!saved.truncated || !saved.steps?.length) return saved;
    if (!full[name]) {
      const earlier = saved.cells ?? Object.fromEntries(Object.entries(cells).filter(([key]) => key < name));
      const again = await runSteps(table, saved.steps, { params, cells: earlier, extras, finalLimit: PASS_LIMIT, failOnSystemError });
      if (!again.final) throw Object.assign(Error(`${name} 셀을 전체 행으로 다시 계산하지 못했습니다.`), { user: true });
      if (again.final.truncated) throw Object.assign(Error(`${name} 셀 결과가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘어 다른 셀에서 쓸 수 없습니다.`), { user: true });
      full[name] = again.final;
    }
    return full[name];
  };
  try {
    for (const [index, step] of steps.entries()) {
      const started = Date.now();
      const last = index === steps.length - 1, spread = last && distribution, thin = last && even, limit = last ? (spread ? Math.max(finalLimit, DIST_LIMIT) : finalLimit) : PASS_LIMIT;
      try {
        let result;
        if (step.language === 'sql') {
          if (current && index > 0) await loadPrev(db, current);
          for (const [, number] of step.code.matchAll(CELL_REF)) {
            const name = 'cell_' + number;
            if (loaded.has(name)) continue;
            await loadPrev(db, await cellResult(name), name); loaded.add(name);
          }
          const prepared = await selectOnly(db, substitute(step.code, params));
          const reader = await withTimeout(db, prepared.runAndReadUntil(limit + 1), 20000);
          result = readResult(reader, limit);
          if (last && result.truncated) result.total = await countRows(db, substitute(step.code, params));
          if (spread) {
            const keep = distRows(result.columns.length, finalLimit), total = result.truncated ? result.total : result.rows.length;
            const spec = spreadSpec(distribution), vi = spec ? result.columns.indexOf(spec.value) : -1, gi = spec?.group ? result.columns.indexOf(spec.group) : -1;
            const byValue = vi >= 0 && (!spec.group || gi >= 0);
            if (!result.truncated && total > keep)
              result = { ...result, ...((byValue && pickSpread(result.rows, keep, gi, vi, spec)) || { rows: pickRows(result.rows, keep) }), truncated: true, sampled: true, total };
            else if (result.truncated && total > keep) {
              const code = substitute(step.code, params);
              result = (byValue && await spreadSorted(db, code, keep, gi, vi, spec).catch(() => null)) || await spreadSql(db, code, keep, total);
            }
            else if (result.truncated) result = { ...result, rows: result.rows.slice(0, keep) };   // could not be counted: its first rows, as before
          } else if (thin && result.truncated && result.total > finalLimit) result = await spreadSql(db, substitute(step.code, params), finalLimit, result.total, thin === 'jitter');
        } else if (step.language === 'python') {
          const input = current ?? await currentData(db);
          const referenced = {};
          for (const name of new Set([...step.code.matchAll(CELL_REF)].map(([, n]) => 'cell_' + n)))
            if (cells[name]) { const r = await cellResult(name); referenced[name] = { columns: r.columns, rows: r.rows }; }
          result = await runPython(input, step.code, { params: Object.fromEntries(params.map(p => [p.name, p.type === 'number' ? Number(p.value) : p.value])), cells: referenced, limit, spread: spread || thin ? DIST_VALUES : 0, jitter: thin === 'jitter', floor: finalLimit, dist: spread ? spreadSpec(distribution) : null });
        } else throw Object.assign(Error('알 수 없는 단계 언어입니다.'), { user: true });
        if (!last && result.truncated) throw Object.assign(Error(`이 단계 결과가 ${PASS_LIMIT.toLocaleString('ko-KR')}행을 넘어 다음 단계로 넘길 수 없습니다. 이 단계에서 필요한 행·열만 남기거나 먼저 집계하세요.`), { user: true });
        current = result;
        outputs.push({ index, ok: true, ms: Date.now() - started, columns: result.columns, rows: result.rows, truncated: result.truncated });
      } catch (error) {
        if (failOnSystemError && (error.infrastructure || ['ENOENT', 'ENOSPC', 'EIO', 'EACCES', 'EMFILE'].includes(error.code) ||
          /^(IO|INTERNAL|FATAL|Out of Memory) Error:/i.test(error.message))) throw error;
        outputs.push({ index, ok: false, ms: Date.now() - started, error: error.user ? error.message : String(error.message ?? error).slice(0, 600) });
        return { outputs, final: null };
      }
    }
    return { outputs, final: current };
  } finally { db.closeSync(); instance.closeSync(); }
}

const PYTHON_ROW_LIMIT = 300_000;
async function currentData(db) {
  const count = Number((await db.runAndReadAll('SELECT COUNT(*) FROM data')).getRowsJson()[0][0]);
  if (count > PYTHON_ROW_LIMIT) throw Object.assign(Error(`원본이 ${count.toLocaleString('ko-KR')}행이라 Python 첫 단계로 넘기기엔 큽니다. 먼저 SQL 단계로 필요한 행·열을 줄이세요(최대 ${PYTHON_ROW_LIMIT.toLocaleString('ko-KR')}행).`), { user: true });
  const reader = await db.runAndReadAll('SELECT * FROM data');
  const { columns, rows } = readResult(reader);
  const all = reader.getRowsJson().length > MAX_ROWS ? readAll(reader) : rows;
  return { columns, rows: all };
}
function readAll(reader) {
  const numeric = reader.columnTypes().map(type => NUMERIC_TYPE.test(String(type)));
  return reader.getRowsJson().map(row => row.map((v, i) =>
    numeric[i] && typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? asNumber(v) : jsonValue(v)));
}
async function loadPrev(db, table, name = 'prev') {
  // lock_configuration is on, but creating temporary tables is not a setting.
  await db.run(`DROP TABLE IF EXISTS ${name}`);
  const text = v => v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // SQL results carry their DuckDB types (so empty results, codes like 01234 and
  // booleans survive); Python results are typed from their values.
  const carried = Array.isArray(table.types) && table.types.length === table.columns.length;
  const types = carried ? table.types.map(t => SCALAR_TYPE.test(t) ? t : 'VARCHAR')
    : columnTypes(table.columns, table.rows.map(r => r.map(v => text(v) ?? '')));
  const cols = table.columns.map((name, i) => `row_data[${i + 1}] AS ${quote(name)}`).join(', ');
  await db.run(`CREATE TEMP TABLE ${name}_raw AS SELECT ${cols} FROM UNNEST(?) AS t(row_data)`,
    [listValue(table.rows.map(row => listValue(row.map(text))))], [LIST(LIST(VARCHAR))]);
  const typed = table.columns.map((name, i) => carried ? (types[i] === 'VARCHAR' ? quote(name) : `TRY_CAST(${quote(name)} AS ${types[i]}) AS ${quote(name)}`)
    : castExpression(name, types[i])).join(', ');
  await db.run(`CREATE TEMP TABLE ${name} AS SELECT ${typed} FROM ${name}_raw`);
  await db.run(`DROP TABLE ${name}_raw`);
}

export const sha256 = text => createHash('sha256').update(text).digest('hex');

// Internal full read (no row cap) for the specialist layer on large files.
export async function selectAll(table, sql) {
  const { instance, db } = await openTable(table);
  try {
    const prepared = await selectOnly(db, sql);
    const reader = await prepared.runAndReadAll();
    return { columns: reader.columnNames(), rows: readAll(reader) };
  } finally { db.closeSync(); instance.closeSync(); }
}

// Schema and sample of an attached table, for the agent's prompt.
export async function describeExtra(alias, table) {
  const { instance, db } = await openTable(table, []);
  try {
    const n = Number((await db.runAndReadAll('SELECT COUNT(*) FROM data')).getRowsJson()[0][0]);
    const described = (await db.runAndReadAll('DESCRIBE data')).getRowObjects();
    const sample = readResult(await db.runAndReadUntil('SELECT * FROM data LIMIT 5', 5));
    return { alias, rowCount: n, columns: described.map(r => ({ name: String(r.column_name), type: String(r.column_type) })), sample };
  } finally { db.closeSync(); instance.closeSync(); }
}
