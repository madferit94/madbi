import { describeTable, selectAll } from './analysis-engine.server.mjs';

// A quick look at a source table for things that make an analysis wrong before it
// starts: failed-collection markers, mostly-empty rows, several values packed into
// one text cell, numbers stored with stray text, duplicate rows, empty columns.
// Everything is counted by the engine on this Mac; nothing is changed.
const q = name => '"' + String(name).replaceAll('"', '""') + '"';
const text = name => `CAST(${q(name)} AS VARCHAR)`;
const cache = (globalThis.__madbiHealth ??= new Map());
const MARKER = 'http[_ -]?[45][0-9]{2}|not[_ -]?found|error|failed|failure|timeout|n/?a|null|none';
const isMarker = name => `regexp_full_match(TRIM(${text(name)}), '${MARKER}', 'i')`;
const PAREN_DATE = `\\((?:[A-Za-z]+ \\d{1,2},? \\d{4}|\\d{4}[-./]\\d{1,2}[-./]\\d{1,2})\\)\\s*$`;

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
  const counts = markerColumns.length ? await one(`SELECT ${markerColumns.map(c => `COUNT(*) FILTER (WHERE ${isMarker(c.name)})`).join(', ')} FROM data`) : [];
  for (const [index, c] of markerColumns.entries()) {
    const n = Number(counts[index]);
    if (!n) continue;
    const examples = await many(`SELECT LOWER(TRIM(${text(c.name)})) AS v, COUNT(*) AS n FROM data
      WHERE ${isMarker(c.name)} GROUP BY 1 ORDER BY n DESC, v LIMIT 5`);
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
export const healthLines = health => (health?.issues ?? []).filter(i => i.level === 'warn').map(i => '- ' + i.text);
