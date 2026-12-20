import { describeTable, selectAll } from './analysis-engine.server.mjs';

// A quick look at a source table for things that make an analysis wrong before it
// starts: failed-collection markers, mostly-empty rows, several values packed into
// one text cell, numbers stored with stray text, numbers standing in for a missing
// value (-200, 999), one time repeated on several rows, duplicate rows, empty columns.
// Everything is counted by the engine on this Mac; nothing is changed.
const q = name => '"' + String(name).replaceAll('"', '""') + '"';
const text = name => `CAST(${q(name)} AS VARCHAR)`;
const cache = (globalThis.__madbiHealth ??= new Map());
// A lone question mark (UCI files such as the census income one write ‘?’ for unknown), 'nan' and Excel's error values
// saved into a CSV (#N/A, #DIV/0! …) stand for a missing value too.
const MISSING = '\\?|nan|#n/a|#div/0!|#value!|#ref!|#name\\?|#num!|#null!';
const MARKER = `http[_ -]?[45][0-9]{2}|not[_ -]?found|error|failed|failure|timeout|n/?a|null|none|${MISSING}`;
// In a column that also holds a success value (success/failure of a campaign, a test, a request) a failure is an outcome, not a broken row.
const OUTCOME_MARKER = `http[_ -]?[45][0-9]{2}|not[_ -]?found|timeout|n/?a|null|none|${MISSING}`;
const SUCCESS = /^(success|successful|succeeded|pass|passed|ok|성공)$/i;
const isMarker = (name, outcome = false) => `regexp_full_match(TRIM(${text(name)}), '${outcome ? OUTCOME_MARKER : MARKER}', 'i')`;
const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|DOUBLE|DECIMAL)/;
const PAREN_DATE = `\\((?:[A-Za-z]+ \\d{1,2},? \\d{4}|\\d{4}[-./]\\d{1,2}[-./]\\d{1,2})\\)\\s*$`;

// Numbers that stand in for a missing value (-200, -999, 9999 …): a code-like lowest or highest value that repeats and
// sits apart from the column's other values (all of them at or above zero, or a gap of at least half their range), plus
// columns holding (almost) nothing but a number that other columns already use that way.
// One entry per code, however many columns use it: [{code, hits: [{column, rows, all?}], rows}]. Also used by the cleaning cell.
export async function missingCodes(table, d) {
  d ??= await describeTable(table);
  const nums = d.columns.filter(c => NUMERIC.test(String(c.type))).slice(0, 60);
  if (!nums.length || d.rowCount < 10) return [];
  const one = async sql => (await selectAll(table, sql)).rows[0];
  const ends = (await one(`SELECT ${nums.map(c => `MIN(${q(c.name)}), MAX(${q(c.name)})`).join(', ')} FROM data`)).map(Number);
  const codes = new Map(), alone = [];
  for (const [i, c] of nums.entries()) for (const [v, low] of [[ends[i * 2], true], [ends[i * 2 + 1], false]]) {
    if (!Number.isFinite(v) || !(low ? /^-(9+|[1-9]0{2,})$/ : /^9{2,}$/).test(String(v))) continue;
    const col = q(c.name), [n, others, restLow, restHigh] = (await one(`SELECT COUNT(*) FILTER (WHERE ${col} = ${v}), COUNT(*) FILTER (WHERE ${col} <> ${v}),
      MIN(${col}) FILTER (WHERE ${col} <> ${v}), MAX(${col}) FILTER (WHERE ${col} <> ${v}) FROM data`)).map(Number);
    if (n < 3) continue;
    // A column with (almost) nothing but this number, e.g. a sensor that was off for the whole file: it counts only when
    // other columns show the same number standing in for a blank.
    if (others < 3) { alone.push([v, { column: c.name, rows: n, at: i, ...(others === 0 && { all: true }) }]); continue; }
    const gap = low ? restLow - v : v - restHigh;
    if (!(gap > 0 && ((low && restLow >= 0) || gap >= (restHigh - restLow) * .5))) continue;
    if (!codes.has(v)) codes.set(v, []);
    codes.get(v).push({ column: c.name, rows: n, at: i });
  }
  for (const [v, hit] of alone) codes.get(v)?.push(hit);
  return [...codes].map(([code, hits]) => ({ code, hits: hits.sort((a, b) => a.at - b.at).map(({ at, ...h }) => h), rows: hits.reduce((sum, h) => sum + h.rows, 0) }));
}

// One time written on several rows with the measured value repeated on each (a highway count with a row per weather
// description of that hour): adding up by time counts that value again on every row. A time column counts when most
// of its values are distinct, at least 3 of them repeat, and inside every repeat a numeric column with many distinct
// values stays the same while some other column differs (whole-row copies are the duplicate check's).
// [{column, times, rows: extra rows, same: [columns], differ: [columns]}]
export async function repeatedTimes(table, d) {
  d ??= await describeTable(table);
  const times = d.columns.filter(c => /^(TIMESTAMP|DATE)/.test(String(c.type))).slice(0, 3);
  if (!times.length || d.rowCount < 20) return [];
  const one = async sql => (await selectAll(table, sql)).rows[0];
  const found = [];
  for (const t of times) {
    const key = q(t.name);
    const [filled, keys] = (await one(`SELECT COUNT(${key}), COUNT(DISTINCT ${key}) FROM data`)).map(Number);
    if (keys === filled || keys < filled * .5) continue;
    const others = d.columns.filter(c => c.name !== t.name).slice(0, 60);
    const nums = others.filter(c => NUMERIC.test(String(c.type)));
    const repeated = `FROM data WHERE ${key} IS NOT NULL GROUP BY ${key} HAVING COUNT(*) > 1`;
    const row = (await one(`SELECT COUNT(*), SUM(n - 1)${others.map((c, i) => `, MAX(d${i})`).join('')}
      FROM (SELECT COUNT(*) AS n${others.map((c, i) => `, COUNT(DISTINCT ${q(c.name)}) AS d${i}`).join('')} ${repeated})`)).map(Number);
    const [groups, extra] = row, inside = row.slice(2);
    if (groups < 3) continue;
    const spread = nums.length ? (await one(`SELECT ${nums.map(c => `COUNT(DISTINCT ${q(c.name)})`).join(', ')} FROM data`)).map(Number) : [];
    let same = nums.filter((c, i) => inside[others.indexOf(c)] === 1 && spread[i] >= Math.max(50, keys * .05)).map(c => c.name);
    // The time itself in another form (Unix seconds, a running number) is the same inside a repeat too: not a measured value.
    if (same.length) { const r = (await one(`SELECT ${same.map(c => `corr(epoch(${key}), ${q(c)})`).join(', ')} FROM data`)).map(Number);
      same = same.filter((c, i) => !(Math.abs(r[i]) > .999)); }
    const differ = others.filter((c, i) => inside[i] > 1).map(c => c.name);
    if (same.length && differ.length) found.push({ column: t.name, times: groups, rows: extra, same, differ });
  }
  return found;
}

export async function dataHealth(table, key) {
  const hit = key && cache.get(key);
  if (hit) return hit;
  const d = await describeTable(table);
  const total = d.rowCount, cols = d.columns, issues = [];
  if (!total || !cols.length) return { total, issues };
  const one = async sql => (await selectAll(table, sql)).rows[0];
  const many = async sql => (await selectAll(table, sql)).rows;
  const empty = c => `(${q(c.name)} IS NULL OR TRIM(${text(c.name)}) = '')`;
  const texts = cols.filter(c => c.type === 'VARCHAR').slice(0, 40);

  // A first line that is a row of values, not column names (a file saved without names, like many UCI files): that row
  // is lost from the table and the names mean nothing. It counts when at least two names are numbers that do not climb
  // from left to right (2019, 2020, 2021 … over yearly columns, 1 … 12 over months or 0.1, 0.5, 0.9 over quantiles are
  // real names), and at least half of the names fit as a value of their own column (inside its range, or one of its
  // few text values).
  {
    const name = c => String(c.name).trim(), NUMBER_NAME = /^[+-]?(\d+\.?\d*|\.\d+)$/;
    const named = cols.filter(c => NUMBER_NAME.test(name(c))).map(c => Number(name(c)));
    const climbs = named.every((v, i) => !i || v > named[i - 1]);
    const numbered = cols.filter(c => NUMERIC.test(String(c.type)) && NUMBER_NAME.test(name(c)));
    if (cols.length >= 3 && numbered.length && named.length >= 2 && !climbs) {
      const ends = (await one(`SELECT ${numbered.map(c => `MIN(${q(c.name)}), MAX(${q(c.name)})`).join(', ')} FROM data`)).map(Number);
      const fit = [...numbered.filter((c, i) => Number(name(c)) >= ends[2 * i] && Number(name(c)) <= ends[2 * i + 1]),
        ...cols.filter(c => c.values?.some(v => String(v).trim() === name(c)))];
      if (fit.length * 2 >= cols.length) {
        const shown = fit.slice(0, 3).map(c => `‘${name(c)}’`).join(', ');
        issues.push({ kind: 'header-values', level: 'warn', columns: fit.map(c => c.name),
          text: `열 이름 ${cols.length}개 중 ${fit.length}개(${shown} 등)가 그 열의 값처럼 보입니다. 파일 첫 줄이 열 이름이 아니라 첫 행의 값이라면 그 행 하나가 표에서 빠졌고 열 이름도 뜻이 없습니다. 첫 줄에 열 이름을 넣은 파일로 다시 올리면 정확합니다.`,
          agent: '열의 뜻은 값으로 짐작해 쓰고, 짐작한 뜻과 첫 행 하나가 빠졌을 수 있다는 것을 note에 적어라.' });
      }
    }
  }
  // Rows with half or more of their cells empty.
  if (cols.length >= 3) {
    const n = Number((await one(`SELECT COUNT(*) FROM data WHERE (${cols.slice(0, 200).map(c => `CASE WHEN ${empty(c)} THEN 1 ELSE 0 END`).join(' + ')}) * 2 >= ${Math.min(cols.length, 200)}`))[0]);
    if (n) issues.push({ kind: 'sparse-rows', level: n / total >= .05 ? 'warn' : 'note', rows: n,
      text: `값이 절반 이상 비어 있는 행이 ${n.toLocaleString('ko-KR')}개(${(n / total * 100).toFixed(1)}%) 있습니다.` });
  }
  // Columns that are empty everywhere.
  const blank = cols.filter(c => c.nulls >= total).map(c => c.name);
  if (blank.length) issues.push({ kind: 'empty-columns', level: 'note', columns: blank.slice(0, 8), text: `전부 비어 있는 열: ${blank.slice(0, 8).join(', ')}${blank.length > 8 ? ' 외' : ''}` });
  // Count whole-cell markers across all text columns. Only the displayed examples are capped.
  const markerColumns = cols.filter(c => c.type === 'VARCHAR');
  const outcome = c => Boolean(c.values?.some(v => SUCCESS.test(String(v).trim())));
  const counts = markerColumns.length ? await one(`SELECT ${markerColumns.map(c => `COUNT(*) FILTER (WHERE ${isMarker(c.name, outcome(c))})`).join(', ')} FROM data`) : [];
  for (const [index, c] of markerColumns.entries()) {
    const n = Number(counts[index]);
    if (!n) continue;
    const examples = await many(`SELECT LOWER(TRIM(${text(c.name)})) AS v, COUNT(*) AS n FROM data
      WHERE ${isMarker(c.name, outcome(c))} GROUP BY 1 ORDER BY n DESC, v LIMIT 5`);
    const values = examples.map(([value, count]) => `${value} ${Number(count).toLocaleString('ko-KR')}행`);
    issues.push({ kind: 'failed-rows', level: 'warn', column: c.name, rows: n, values,
      text: `‘${c.name}’ 열에서 실패·결측 표시에 쓰이는 값과 일치한 행은 총 ${n.toLocaleString('ko-KR')}개입니다(예: ${values.join(', ')}). 열의 의미와 제외 기준을 확인해 주세요.` });
  }
  // Text cells that look like several values glued together.
  if (texts.length) {
    const parts = texts.flatMap(c => [`COUNT(*) FILTER (WHERE NOT ${empty(c)})`,
      `COUNT(*) FILTER (WHERE regexp_matches(${text(c.name)}, '[^0-9\\s]\\s+\\d+\\s*$'))`,
      `COUNT(*) FILTER (WHERE regexp_matches(${text(c.name)}, '^\\s*\\d+\\s+[^0-9\\s]'))`,
      `COUNT(*) FILTER (WHERE regexp_matches(${text(c.name)}, '${PAREN_DATE}'))`]);
    const counts = (await one(`SELECT ${parts.join(', ')} FROM data`)).map(Number);
    for (const [i, c] of texts.entries()) {
      const [filled, tail, head, date] = counts.slice(i * 4, i * 4 + 4);
      if (filled < 5) continue;
      // A number at either end only counts when the same name shows up with different numbers
      // (“Fiorentina 1”, “Fiorentina 0”) — not for names that simply contain one (“Schalke 04”).
      const varies = async pattern => { const [full, bare] = (await one(`SELECT COUNT(DISTINCT ${text(c.name)}), COUNT(DISTINCT regexp_replace(${text(c.name)}, '${pattern}', '')) FROM data WHERE NOT ${empty(c)}`)).map(Number);
        return bare < full * .8; };
      const found = [date / filled >= .6 && '괄호 안 날짜', head / filled >= .6 && await varies('^\\s*\\d+\\s+') && '앞에 붙은 숫자',
        tail / filled >= .6 && await varies('\\s+\\d+\\s*$') && '끝에 붙은 숫자'].filter(Boolean);
      if (!found.length) continue;
      const sample = (await many(`SELECT DISTINCT ${text(c.name)} FROM data WHERE NOT ${empty(c)} LIMIT 2`)).map(r => String(r[0]).slice(0, 50));
      issues.push({ kind: 'packed-values', level: 'warn', column: c.name, found, sample,
        text: `‘${c.name}’ 열의 값에 ${found.join('·')}가 섞여 있습니다(예: ${sample.map(s => `“${s}”`).join(', ')}). 이름과 숫자·날짜가 한 칸에 들어간 것으로 보이니, 나눠서 써야 정확합니다.` });
    }
  }
  // Text columns that are almost all numbers, with a few values that are not.
  for (const c of texts.filter(c => !c.values).slice(0, 20)) {
    const [filled, numeric] = (await one(`SELECT COUNT(*) FILTER (WHERE NOT ${empty(c)}), COUNT(*) FILTER (WHERE TRY_CAST(REPLACE(${text(c.name)}, ',', '') AS DOUBLE) IS NOT NULL) FROM data`)).map(Number);
    if (filled >= 10 && numeric / filled >= .8 && numeric < filled) {
      const bad = (await many(`SELECT DISTINCT ${text(c.name)} FROM data WHERE NOT ${empty(c)} AND TRY_CAST(REPLACE(${text(c.name)}, ',', '') AS DOUBLE) IS NULL LIMIT 3`)).map(r => String(r[0]).slice(0, 30));
      issues.push({ kind: 'mixed-number', level: 'warn', column: c.name, rows: filled - numeric, sample: bad,
        text: `‘${c.name}’ 열은 대부분 숫자인데 숫자가 아닌 값이 ${(filled - numeric).toLocaleString('ko-KR')}개 있어 글자로 읽혔습니다(예: ${bad.map(s => `“${s}”`).join(', ')}).` });
    }
  }
  // Numbers standing in for a missing value (see missingCodes): one issue per code.
  for (const { code, hits, rows } of await missingCodes(table, d)) {
    const names = hits.slice(0, 4).map(h => h.column).join(', ') + (hits.length > 4 ? ' 외' : '');
    const all = hits.filter(h => h.all).map(h => h.column), allNames = all.slice(0, 4).join(', ') + (all.length > 4 ? ' 외' : '');
    issues.push({ kind: 'missing-code', level: 'warn', code, columns: hits.map(h => h.column), rows,
      text: `‘${code}’ 값이 ${hits.length}개 열(${names})에 모두 ${rows.toLocaleString('ko-KR')}번 나옵니다. 그 열의 다른 값과 동떨어진 끝값이라 빈 값 대신 쓴 숫자로 보입니다.${all.length ? ` 그중 ${allNames} 열은 모든 값이 ${code}입니다(사실상 빈 열).` : ''} 분석을 요청하면 AI에게 이 값을 빈 값으로 보고 계산하라고 알립니다(실제 값이라면 요청에 그렇게 적어 주세요).`,
      agent: `행을 빼지 말고, 평균·합계·최솟값 같은 계산에서는 이 값을 빈 값으로 보고 계산하라(예: NULLIF(열, ${code})). 그렇게 했으면 note에 적어라.` });
  }
  // One time on several rows with the measured value repeated (see repeatedTimes).
  for (const { column, times, rows, same, differ } of await repeatedTimes(table, d)) {
    const list = names => names.slice(0, 3).join(', ') + (names.length > 3 ? ' 등' : '');
    issues.push({ kind: 'repeated-time', level: 'warn', column, rows, times, same, differ,
      text: `‘${column}’ 열에서 같은 시각 ${times.toLocaleString('ko-KR')}개가 두 번 이상 나와 ${rows.toLocaleString('ko-KR')}행이 더 있습니다. 같은 시각 행끼리 ${list(same)} 값은 같고 ${list(differ)}만 다릅니다. 한 번 잰 값을 여러 행에 나눠 적은 것으로 보이니, 시각·날짜별로 합하면 같은 ${same[0]} 값이 여러 번 더해집니다.`,
      agent: `${column} 단위나 더 큰 단위(날짜·월 등)로 ${list(same)}의 합계·평균·개수를 낼 때는 같은 ${column}을 한 번만 세라(예: 먼저 ${column}별로 한 행으로 줄인 뒤 집계). ${list(differ)}별로 나눠 볼 때는 그대로 써도 된다. 그렇게 했으면 note에 적어라.` });
  }
  // Exact duplicate rows.
  if (total <= 2_000_000 && cols.length <= 200) {
    const distinct = Number((await one(`SELECT COUNT(*) FROM (SELECT DISTINCT * FROM data)`))[0]);
    if (distinct < total) issues.push({ kind: 'duplicates', level: (total - distinct) / total >= .05 ? 'warn' : 'note', rows: total - distinct,
      text: `완전히 같은 행이 ${(total - distinct).toLocaleString('ko-KR')}개 중복되어 있습니다.` });
  }
  const out = { total, issues };
  if (key) { cache.set(key, out); if (cache.size > 50) cache.delete(cache.keys().next().value); }
  return out;
}
// One line per issue, for the agent's prompt.
export const healthLines = health => (health?.issues ?? []).filter(i => i.level === 'warn').map(i => '- ' + i.text + (i.agent ? ' ' + i.agent : ''));
