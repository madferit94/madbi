// How one cell's result table is shown: calculated columns, a pivot, hidden
// columns, conditional formatting and a totals row. Nothing here changes the
// cell's result; the view is applied to the rows the screen already has.
export const CALC_OPS = [['+','더하기'], ['-','빼기'], ['*','곱하기'], ['/','나누기'], ['%','비율(%)']];
export const AGGS = [['sum','합계'], ['avg','평균'], ['count','건수'], ['min','최솟값'], ['max','최댓값']];
export const RULE_OPS = ['>', '>=', '<', '<=', '=', '!='];
export const TONES = [['red','빨강'], ['amber','주황'], ['green','초록'], ['blue','파랑']];
export const MAX_PIVOT_COLUMNS = 30;
const text = (v, max = 120) => typeof v === 'string' && v.length > 0 && v.length <= max;
const number = v => typeof v === 'number' && Number.isFinite(v);
const has = (list, value) => list.some(([key]) => key === value);

import { validNumberSpec } from './number-format.mjs';
export const emptyView = () => ({calcs:[], pivot:null, hidden:[], formats:[], totals:false, numbers:[]});
export const isEmptyView = v => !v || (!v.calcs?.length && !v.pivot && !v.hidden?.length && !v.formats?.length && !v.totals && !v.numbers?.length);

// Returns a clean copy, or null when the shape is wrong. Column names are checked
// against the result when the view is applied, so a later result with other
// columns degrades (the part is skipped and reported) instead of failing.
export function validTableView(view) {
  if (!view || typeof view !== 'object') return null;
  const out = emptyView();
  const operand = o => o && (text(o.column) ? {column:o.column} : number(o.value) ? {value:o.value} : null);
  if (view.calcs != null) {
    if (!Array.isArray(view.calcs) || view.calcs.length > 12) return null;
    for (const c of view.calcs) {
      const left = operand(c?.left), right = operand(c?.right);
      if (!c || !text(c.name, 60) || !has(CALC_OPS, c.op) || !left || !right || out.calcs.some(x => x.name === c.name)) return null;
      out.calcs.push({name:c.name, left, op:c.op, right});
    }
  }
  if (view.pivot != null) {
    const p = view.pivot;
    if (!Array.isArray(p.rows) || !p.rows.length || p.rows.length > 3 || !p.rows.every(r => text(r)) || new Set(p.rows).size !== p.rows.length ||
        !has(AGGS, p.agg) || (p.agg !== 'count' && !text(p.value)) || (p.column != null && p.column !== '' && (!text(p.column) || p.rows.includes(p.column)))) return null;
    out.pivot = {rows:[...p.rows], column:p.column || '', value:p.agg === 'count' && !text(p.value) ? '' : p.value, agg:p.agg};
  }
  if (view.hidden != null) {
    if (!Array.isArray(view.hidden) || view.hidden.length > 200 || !view.hidden.every(h => text(h))) return null;
    out.hidden = [...new Set(view.hidden)];
  }
  if (view.formats != null) {
    if (!Array.isArray(view.formats) || view.formats.length > 20) return null;
    for (const f of view.formats) {
      if (!f || !(f.column === '*' || text(f.column))) return null;
      if (f.kind === 'scale') out.formats.push({kind:'scale', column:f.column});
      else if (f.kind === 'rule' && RULE_OPS.includes(f.op) && (number(f.value) || text(f.value, 200)) && has(TONES, f.tone))
        out.formats.push({kind:'rule', column:f.column, op:f.op, value:f.value, tone:f.tone});
      else return null;
    }
  }
  out.totals = view.totals === true;
  // How one column's numbers are written (kind and decimals). One entry per column.
  if (view.numbers != null) {
    if (!Array.isArray(view.numbers) || view.numbers.length > 30) return null;
    for (const n of view.numbers) { const spec = validNumberSpec(n); if (!spec || out.numbers.some(x => x.column === spec.column)) return null; out.numbers.push(spec); }
  }
  return out;
}

const blank = v => v === null || v === undefined || v === '';
function calcValue(c, row, index) {
  const pick = o => o.column !== undefined ? row[index.get(o.column)] : o.value;
  const a = pick(c.left), b = pick(c.right);
  if (!number(a) || !number(b)) return null;
  if (c.op === '+') return a + b;
  if (c.op === '-') return a - b;
  if (c.op === '*') return a * b;
  return b === 0 ? null : c.op === '/' ? a / b : a / b * 100;
}
function aggregate(agg, values, count) {
  if (agg === 'count') return count;
  const n = values.filter(number);
  if (!n.length) return null;
  if (agg === 'sum') return n.reduce((s, v) => s + v, 0);
  if (agg === 'avg') return n.reduce((s, v) => s + v, 0) / n.length;
  return agg === 'min' ? Math.min(...n) : Math.max(...n);
}
const label = v => blank(v) ? '(빈 값)' : String(v);

// result: {columns, rows}. Returns the table to draw:
// {columns, rows, tones[row][col], totals: row|null, notes: [text], numeric: [bool]}.
export function applyTableView(result, view) {
  const notes = [];
  let columns = [...result.columns], rows = result.rows.map(r => [...r]);
  if (isEmptyView(view)) return {columns, rows, tones:null, totals:null, notes, display:null, numeric:columns.map((_, i) => rows.some(r => number(r[i])))};
  for (const c of view.calcs ?? []) {
    const index = new Map(columns.map((name, i) => [name, i]));
    const missing = [c.left, c.right].filter(o => o.column !== undefined && !index.has(o.column)).map(o => o.column);
    if (missing.length || index.has(c.name)) { notes.push(`계산 열 ‘${c.name}’: ${missing.length ? '열 ' + missing.join(', ') + '이(가) 결과에 없습니다' : '같은 이름의 열이 이미 있습니다'}.`); continue; }
    rows = rows.map(r => [...r, calcValue(c, r, index)]);
    columns.push(c.name);
  }
  const p = view.pivot;
  if (p) {
    const index = new Map(columns.map((name, i) => [name, i]));
    const missing = [...p.rows, p.column, p.value].filter(name => name && !index.has(name));
    if (missing.length) notes.push(`피벗: 열 ${missing.join(', ')}이(가) 결과에 없어 원래 표를 표시합니다.`);
    else {
      const across = [], seen = new Set(), groups = new Map();
      for (const r of rows) {
        const key = JSON.stringify(p.rows.map(name => r[index.get(name)] ?? null));
        const col = p.column ? label(r[index.get(p.column)]) : '';
        if (p.column && !seen.has(col)) { seen.add(col); across.push(col); }
        if (!groups.has(key)) groups.set(key, {head:p.rows.map(name => r[index.get(name)] ?? null), cells:new Map()});
        const cell = groups.get(key).cells;
        if (!cell.has(col)) cell.set(col, {values:[], count:0});
        const bucket = cell.get(col);
        bucket.count += 1;
        if (p.value) bucket.values.push(r[index.get(p.value)]);
      }
      if (across.length > MAX_PIVOT_COLUMNS) notes.push(`피벗: 가로 열 ‘${p.column}’의 값이 ${across.length}가지라 ${MAX_PIVOT_COLUMNS}개를 넘습니다. 원래 표를 표시합니다.`);
      else {
        const name = AGGS.find(([key]) => key === p.agg)[1] + (p.value ? `(${p.value})` : '');
        const heads = p.column ? across : [name];
        columns = [...p.rows, ...heads, ...(p.column && heads.length > 1 && p.agg !== 'avg' && p.agg !== 'min' && p.agg !== 'max' ? ['전체'] : [])];
        rows = [...groups.values()].map(g => {
          const cells = (p.column ? across : ['']).map(col => { const b = g.cells.get(col); return b ? aggregate(p.agg, b.values, b.count) : (p.agg === 'count' ? 0 : null); });
          const total = columns.at(-1) === '전체' && p.column ? [cells.filter(number).reduce((s, v) => s + v, 0)] : [];
          return [...g.head, ...cells, ...total];
        });
      }
    }
  }
  const hidden = new Set(view.hidden ?? []);
  if (hidden.size) {
    const keep = columns.map((name, i) => hidden.has(name) ? -1 : i).filter(i => i >= 0);
    if (keep.length && keep.length < columns.length) { columns = keep.map(i => columns[i]); rows = rows.map(r => keep.map(i => r[i])); }
  }
  const numeric = columns.map((_, i) => rows.some(r => number(r[i])) && rows.every(r => blank(r[i]) || number(r[i])));
  let tones = null;
  for (const f of view.formats ?? []) {
    const targets = f.column === '*' ? columns.map((_, i) => i).filter(i => f.kind === 'rule' || numeric[i]) : [columns.indexOf(f.column)];
    if (targets[0] === -1 || !targets.length) { notes.push(`서식: 열 ‘${f.column}’이(가) 지금 표에 없습니다.`); continue; }
    tones ??= rows.map(() => columns.map(() => null));
    for (const i of targets) {
      if (f.kind === 'scale') {
        if (!numeric[i]) { if (f.column !== '*') notes.push(`서식: ‘${columns[i]}’은(는) 숫자 열이 아니라 색 단계를 쓸 수 없습니다.`); continue; }
        const values = rows.map(r => r[i]).filter(number), min = Math.min(...values), max = Math.max(...values);
        rows.forEach((r, at) => { if (number(r[i])) tones[at][i] = {scale: max === min ? 0.5 : (r[i] - min) / (max - min)}; });
      } else rows.forEach((r, at) => {
        const v = r[i], target = f.value;
        const hit = number(v) && number(target) ? (f.op === '>' ? v > target : f.op === '>=' ? v >= target : f.op === '<' ? v < target : f.op === '<=' ? v <= target : f.op === '=' ? v === target : v !== target)
          : f.op === '=' ? String(v ?? '') === String(target) : f.op === '!=' ? String(v ?? '') !== String(target) : false;
        if (hit) tones[at][i] = {tone:f.tone};
      });
    }
  }
  let totals = null;
  if (view.totals && rows.length) {
    const sum = name => { const i = columns.indexOf(name); return i >= 0 && numeric[i] ? rows.reduce((s, r) => s + (number(r[i]) ? r[i] : 0), 0) : null; };
    // Before a pivot the hidden operands are still needed: total them from the unhidden rows.
    const all = new Map(result.columns.map((name, i) => [name, result.rows.reduce((s, r) => s + (number(r[i]) ? r[i] : 0), 0)]));
    totals = columns.map((name, i) => {
      if (!numeric[i]) return null;
      const c = !p && (view.calcs ?? []).find(x => x.name === name);
      if (!c || c.op === '+' || c.op === '-') return sum(name);
      // A ratio's total is the ratio of the totals, not the sum of row ratios. A product has no meaningful total.
      if (c.op === '*') return null;
      const side = o => o.column !== undefined ? (all.has(o.column) ? all.get(o.column) : sum(o.column)) : o.value;
      const a = side(c.left), b = side(c.right);
      return !number(a) || !number(b) || b === 0 ? null : c.op === '/' ? a / b : a / b * 100;
    });
  }
  // A pivot's value columns are written like the column they were made from.
  const specs = new Map((view.numbers ?? []).map(n => [n.column, n]));
  const across = p && columns.length > p.rows.length ? specs.get(p.value) : null;
  const display = specs.size ? columns.map((name, i) => specs.get(name) ?? (across && i >= p.rows.length ? across : null)) : null;
  return {columns, rows, tones, totals, notes, numeric, display};
}
