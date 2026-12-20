// Chart statistics use every row returned by the selected cell.
export function chartNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Exact value and blank counts per group of a long result whose chart rows were picked by value (spreadBy, see the
// engine's spreadSorted), when they were picked for this very chart: Map group (null: no grouping) → {rows, blanks, values}.
// null when they were picked for another column or grouping: small groups keep more than their share of rows, so
// rows picked per group are not a fair sample of the whole.
export function spreadCounts(result, chart) {
  const s = result?.spreadBy, group = chart?.type === 'box' && chart.x ? chart.x : null;
  if (!s || !Array.isArray(s.groups) || s.value !== chart?.y?.[0] || (s.group ?? null) !== group) return null;
  return new Map(s.groups.map(([key, rows, blanks]) => [group ? key : null, { rows, blanks, values: rows - blanks }]));
}

// Linear interpolation between observations at (n - 1) * q, as in pandas.
function quantile(sorted, q) {
  const index = (sorted.length - 1) * q, at = Math.floor(index), fraction = index - at;
  return fraction ? sorted[at] * (1 - fraction) + sorted[at + 1] * fraction : sorted[at];
}

export function histogramData(rows, column, requestedBins) {
  const values = [];
  let missing = 0, invalid = 0;
  for (const row of rows) {
    const raw = row[column], value = chartNumber(raw);
    if (value !== null) values.push(value);
    else if (raw == null || (typeof raw === 'string' && !raw.trim())) missing++;
    else invalid++;
  }
  values.sort((a,b) => a-b);
  const n = values.length;
  if (!n) return {bins:[], n, missing, invalid};
  let low = values[0], high = values[n - 1];
  let count = requestedBins;
  if (count == null) {
    const width = 2 * (quantile(values,.75) - quantile(values,.25)) / Math.cbrt(n);
    count = high === low ? 5 : width > 0 ? Math.ceil((high-low) / width) : Math.ceil(Math.sqrt(n));
  }
  count = Math.min(40, Math.max(5, count || 5));
  if (high === low) {
    const padding = Math.max(.5, Math.abs(low) * .01);
    low = Math.max(-Number.MAX_VALUE, low - padding);
    high = Math.min(Number.MAX_VALUE, high + padding);
  }
  const edges = Array.from({length:count+1}, (_,i) => {
    const t = i / count;
    return i === 0 ? low : i === count ? high : Number.isFinite(high-low) ? low + (high-low)*t : low*(1-t) + high*t;
  });
  const bins = edges.slice(1).map((upper,i) => ({lower:edges[i],upper,count:0}));
  let idx = 0;
  for (const value of values) {
    while (idx < count-1 && value >= edges[idx+1]) idx++;
    bins[idx].count++;
  }
  return {bins,n,missing,invalid};
}

export function boxData(rows, groupIndex, valueIndex) {
  const groups = new Map();
  for (const row of rows) {
    const v = chartNumber(row[valueIndex]);
    if (v === null) continue;
    const group = groupIndex < 0 ? '전체' : row[groupIndex];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(v);
  }
  return Array.from(groups, ([group, values]) => {
    values.sort((a,b) => a-b);
    const q1 = quantile(values,.25), median = quantile(values,.5), q3 = quantile(values,.75);
    const fence = 1.5 * (q3 - q1), lower = q1 - fence, upper = q3 + fence;
    const whiskerLow = values.find(v => v >= lower);
    const whiskerHigh = values.findLast(v => v <= upper);
    return {group, n:values.length, min:values[0], max:values.at(-1), q1, median, q3, whiskerLow, whiskerHigh,
      outliers:values.filter(v => v < lower || v > upper)};
  });
}

// Preserve first-seen category/series order. Use column indexes, including when a
// series happens to have the same name as the original category column.
export function categoryData(result, spec) {
  const xi = result.columns.indexOf(spec.x);
  const indices = spec.y.map(n => result.columns.indexOf(n));
  if (xi < 0 || !indices.length || indices.some(i=>i<0)) return null;
  if (!spec.series) return {series:spec.y, categories:result.rows.map(row => ({
    label:row[xi], values:indices.map(i=>chartNumber(row[i]))}))};
  const si = result.columns.indexOf(spec.series);
  if (si < 0 || indices.length !== 1) return null;
  const columns = new Map(), categories = new Map(), series = [];
  for (const row of result.rows) {
    // Keep the type in the key: null, "(빈 값)", 1 and "1" are distinct inputs.
    const raw = row[si] ?? null;
    const seriesKey = JSON.stringify(raw);
    if (!columns.has(seriesKey)) {
      columns.set(seriesKey, series.length);
      series.push(raw === null ? '(빈 값)' : typeof raw === 'string' ? raw : seriesKey);
    }
    const key = row[xi];
    if (!categories.has(key)) categories.set(key, []);
    const values = categories.get(key), index = columns.get(seriesKey), value = chartNumber(row[indices[0]]);
    if (value !== null) values[index] = (values[index] ?? 0) + value;
  }
  // When the ordinary labels are ambiguous, quote text in the legend and tooltip.
  if (new Set(series).size !== series.length || series.includes('')) {
    for (const [key,index] of columns) series[index] = key === 'null' ? '(빈 값)' : key;
  }
  return {series, categories:Array.from(categories, ([label,values]) => ({label,values:series.map((_,i)=>values[i] ?? null)}))};
}

export function percentages(values) {
  const numbers = values.filter(v => v !== null);
  if (!numbers.length) return {status:'empty',shares:[]};
  const largest = Math.max(...numbers);
  if (numbers.some(v=>v<0)) {
    const sum = numbers.reduce((a,b)=>a+b,0);
    return {status:sum===0 ? 'zero' : 'negative',hasNegative:true,shares:[]};
  }
  if (largest === 0) return {status:'zero',shares:[]};
  // Scaling first avoids overflowing the sum of finite non-negative values.
  const total = numbers.reduce((s,v)=>s + v/largest,0);
  return {status:'ok',shares:values.map(v=>v === null ? null : v/largest/total*100)};
}

// Donut: positive values only, largest first; past `limit` slices the rest become ‘기타’.
// Shares are of the drawn total. Zero, negative and missing values are counted, not drawn.
export function donutData(categories, limit = 8) {
  const items = [], skipped = {zero:0, negative:0, missing:0};
  // One slice per item: rows that repeat an item are added up first (missing values add nothing).
  const merged = new Map();
  for (const c of categories) {
    const key = JSON.stringify(c.label ?? null), v = c.values[0], had = merged.get(key);
    if (!had) merged.set(key, {label:c.label, values:[v ?? null]});
    else if (v !== null && v !== undefined) had.values[0] = (had.values[0] ?? 0) + v;
  }
  for (const c of merged.values()) {
    const v = c.values[0];
    if (v === null || v === undefined) skipped.missing++;
    else if (v < 0) skipped.negative++;
    else if (v === 0) skipped.zero++;
    else items.push({label:c.label, value:v});
  }
  items.sort((a,b) => b.value - a.value);
  let slices = items;
  if (items.length > limit) {
    const rest = items.slice(limit - 1);
    slices = [...items.slice(0, limit - 1), {label:`기타 ${rest.length}개`, value:rest.reduce((s,r)=>s+r.value,0), other:true}];
  }
  const largest = slices.length ? slices[0].value : 0;
  const total = slices.reduce((s,r) => s + r.value / largest, 0);
  return {slices:slices.map(s => ({...s, share: s.value / largest / total * 100})), total:slices.reduce((s,r)=>s+r.value,0), skipped};
}

// Waterfall: each step starts where the previous ended; a final bar shows the sum.
export function waterfallData(categories) {
  const values = categories.map(c => c.values[0]).filter(v => v !== null && v !== undefined);
  // Plain decimals are added exactly as scaled whole numbers, so a running total past 2^53
  // does not lose the small steps. Values in exponent form fall back to ordinary addition.
  const texts = values.map(v => Number.isFinite(v) ? String(v) : 'e');
  const exact = texts.every(t => !t.includes('e'));
  const places = exact ? Math.max(0, ...texts.map(t => (t.split('.')[1] ?? '').length)) : 0;
  const scaled = v => { const [whole, frac = ''] = String(v).split('.'); return BigInt(whole + frac.padEnd(places, '0')); };
  let run = exact ? 0n : 0;
  const at = () => exact ? Number(run) / 10 ** places : run;
  const steps = [];
  for (const c of categories) {
    const v = c.values[0];
    if (v === null || v === undefined) continue;
    const from = at();
    run += exact ? scaled(v) : v;
    steps.push({label:c.label, delta:v, from, to:at()});
  }
  if (steps.length) steps.push({label:'합계', delta:at(), from:0, to:at(), total:true});
  return steps;
}

// Heatmap scale: position of a value between the smallest and largest drawn value.
export function heatScale(categories) {
  const values = categories.flatMap(c => c.values).filter(v => v !== null && v !== undefined);
  if (!values.length) return {min:null, max:null, at:() => null};
  const min = Math.min(...values), max = Math.max(...values);
  return {min, max, at: v => v === null || v === undefined ? null : max === min ? .5 : (v - min) / (max - min)};
}
