// Browser side: a picked or dropped CSV as UTF-8 without a BOM (Excel's Korean
// CSVs are often CP949/EUC-KR, UTF-16, or UTF-8 with a BOM). Returns the file to upload.
export async function toUtf8Csv(file) { const table = await dropPreamble(await utf8Csv(file)); return keepNote(await toCommaCsv(table), table); }
// The same, with the choice a file that reads two ways needs: {file, options:[[separator, columns]], used}. file.openQuoteLine is set when a quote never closes.
export async function readableCsv(file, separator = null) {
  const utf8 = await dropPreamble(await utf8Csv(file));
  const options = csvSeparator(await utf8.slice(0, Math.min(utf8.size, 256 * 1024)).text(), true);
  const used = separator ?? (options.some(o => o[0] === ',') || !options.length ? ',' : options[0][0]);
  return { file: keepNote(await toCommaCsv(utf8, options.length > 1 ? used : null), utf8), options, used };
}
const keepNote = (made, from) => { if (made !== from && from.skippedLines) Object.assign(made, { skippedLines: from.skippedLines, skippedFirst: from.skippedFirst }); return made; };

// Lines above the table: a title, “Data Source”, an update date, blank lines (downloads from statistics sites,
// report-style sheets saved as CSV). Found when, for one separator, the lines from one line on all have the same number
// of columns (two or more, with at least two rows under it), that line reads as column names (half or more filled, not
// all numbers) and every line above it has at most half as many columns, or (three or more columns) only a first
// value, as Excel pads a title in A1 with commas. Returns {at, lines, first}: where the table starts in the text, how
// many lines come before it and the first of them; null when the text starts with its table.
const NUMBERISH = /^[+-]?[\d.,%\s]+$/;
function lineFields(line, d) {
  const out = []; let field = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c !== '"') field += c; else if (line[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
    else if (c === '"' && !field.trim()) { quoted = true; field = ''; }
    else if (c === d) { out.push(field.trim()); field = ''; }
    else field += c;
  }
  out.push(field.trim());
  return out;
}
export function preambleLines(text, whole = true) {
  const lines = []; let start = 0, quoted = false;
  for (let i = 0; i < text.length && lines.length < 60; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) {
      lines.push({ start, text: text.slice(start, i) });
      if (c === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
    }
  }
  if (whole && lines.length < 60 && !quoted && text.slice(start).trim()) lines.push({ start, text: text.slice(start) });
  // Each separator's reading; the one with the most columns wins (decimal commas in a semicolon file give a false
  // two-column comma reading).
  let best = null;
  for (const d of [',', ';', '\t', '|']) {
    const rows = lines.map(l => l.text.trim() ? lineFields(l.text, d) : null);
    for (let s = 1; s < rows.length && s <= 30; s++) {
      const head = rows[s], n = head?.length ?? 0;
      if (n < 2) continue;
      const below = rows.slice(s + 1).filter(Boolean), above = rows.slice(0, s).filter(Boolean);
      if (!above.length || below.length < 2 || below.some(r => r.length !== n)) continue;
      const named = head.filter(v => v !== '');
      if (named.length < Math.max(2, Math.ceil(n / 2)) || named.every(v => NUMBERISH.test(v))) continue;
      const title = r => n >= 3 && r.length === n && r.slice(1).every(v => v === '') && named.length >= n - 1;
      if (above.every(r => r.length * 2 <= n || title(r))) {
        if (!best || n > best.n) best = { n, at: lines[s].start, lines: s, first: lineFields(lines.find(l => l.text.trim()).text, d).filter(Boolean).join(' · ').slice(0, 60) };
        break;
      }
    }
  }
  return best && { at: best.at, lines: best.lines, first: best.first };
}
// The file from its table on (the original is not changed); skippedLines and skippedFirst say what was left out.
export async function dropPreamble(file) {
  const size = Math.min(file.size, 256 * 1024), head = await file.slice(0, size).text();
  const found = preambleLines(head, size === file.size);
  if (!found) return file;
  const made = new File([file.slice(new TextEncoder().encode(head.slice(0, found.at)).length)], file.name, { type: 'text/csv' });
  return Object.assign(made, { skippedLines: found.lines, skippedFirst: found.first });
}
// What the user is told about it (empty when nothing was left out).
export const skippedNote = f => f?.skippedLines ? `맨 위 ${f.skippedLines}줄(‘${f.skippedFirst}’${f.skippedLines > 1 ? ' 등' : ''})은 표 위에 붙은 제목·설명으로 보고 빼고 읽었습니다. ` : '';
async function utf8Csv(file) {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
  const whole = file.size > head.length ? head.lastIndexOf(10) + 1 : head.length;
  let utf8 = true;
  try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, whole)); } catch { utf8 = false; }
  if (utf8 && file.size > head.length) {
    const tail = new Uint8Array(await file.slice(Math.max(head.length, file.size - 1024 * 1024)).arrayBuffer());
    try { new TextDecoder('utf-8', { fatal: true }).decode(tail.subarray(tail.indexOf(10) + 1)); } catch { utf8 = false; }
  }
  const utf16 = (head[0] === 0xFF && head[1] === 0xFE) ? 'utf-16le' : (head[0] === 0xFE && head[1] === 0xFF) ? 'utf-16be' : null;
  if (utf16) return new File([new TextDecoder(utf16).decode(await file.arrayBuffer()).replace(/^﻿/, '')], file.name, { type: 'text/csv' });
  if (!utf8) return new File([new TextDecoder('euc-kr').decode(await file.arrayBuffer())], file.name, { type: 'text/csv' });
  if (head[0] === 0xEF && head[1] === 0xBB && head[2] === 0xBF) return new File([file.slice(3)], file.name, { type: 'text/csv' });
  return file;
}

// Which character separates the columns: counted outside quotes on the first lines. A comma wins when it gives every
// line the same number of columns; otherwise a semicolon, tab or bar that does (European Excel, exports of tools).
export function csvSeparator(text, all = false) {
  const lines = []; let line = '', quoted = false;
  for (let i = 0; i < text.length && lines.length < 12; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === '\n' || c === '\r')) { if (line.trim()) lines.push(line); line = ''; } else line += c;
  }
  if (lines.length < 12 && line.trim() && !quoted) lines.push(line);
  if (lines.length > 2) lines.pop();                      // the last line of a cut piece may be incomplete
  const count = (l, d) => { let n = 0, q = false; for (const c of l) { if (c === '"') q = !q; else if (!q && c === d) n++; } return n; };
  const steady = d => { const n = lines.map(l => count(l, d)); return n.length && n[0] > 0 && n.every(x => x === n[0]) ? n[0] : 0; };
  const found = [';', '\t', '|'].map(d => [d, steady(d)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  const comma = lines.length ? steady(',') : 0;
  // all: every reading that gives the same number of columns on each line (the caller shows the choice when there are two).
  if (all) return [...(comma ? [[',', comma + 1]] : []), ...found.map(([d, n]) => [d, n + 1])];
  if (!lines.length || comma) return ',';
  return found.length ? found[0][0] : ',';
}

// One pass over a CSV text separated by d: each value goes to cell(value, column, row, wasQuoted) and each row end to
// end(). Returns the line where a quote opened and never closed (0 when every quote closed).
function scanCsv(text, d, cell, end) {
  let field = '', col = 0, row = 0, quoted = false, wasQuoted = false, opened = 0, line = 1;
  const put = () => { cell(field, col++, row, wasQuoted); field = ''; wasQuoted = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;      // the line of the file as an editor shows it, also inside a quoted value
    if (quoted) { if (c !== '"') field += c; else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
    else if (c === '"' && field === '') { quoted = true; wasQuoted = true; opened = line; }
    else if (c === d) put();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; put(); end(); col = 0; row++; }
    else field += c;
  }
  if (field !== '' || col > 0) { put(); end(); }
  return quoted ? opened : 0;
}
// European Excel writes decimals with a comma (2,6 = 2.6; 1.234,5 = 1234.5). A column is read that way only when one of
// its values must be (not exactly three digits after the comma: 2,6 · 0,7578 · 12345,678 · 1.234,5) and none reads the
// other way (2.6, 1,234,567); then 1,250 in it is 1.25 too. A column of 1,250-style values alone stays as it was.
const COMMA_DECIMAL = /^[+-]?\d+,\d+$/, POINT_GROUPED = /^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/, MAYBE_THOUSANDS = /^[+-]?\d{1,3},\d{3}$/;
const OTHER_WAY = /^[+-]?(?:\d*\.\d+|\d{1,3}(?:,\d{3}){2,}(?:\.\d+)?)$/;
function decimalCommaColumns(text, d) {
  const seen = [];
  scanCsv(text, d, (value, col, row) => {
    if (row === 0) return;                                   // the header
    const v = value.trim(), s = seen[col] ??= { sure: 0, other: 0 };
    if (POINT_GROUPED.test(v) || (COMMA_DECIMAL.test(v) && !MAYBE_THOUSANDS.test(v))) s.sure++;
    else if (OTHER_WAY.test(v)) s.other++;
  }, () => {});
  return new Set(seen.flatMap((s, col) => s && s.sure > 0 && s.other === 0 ? [col] : []));
}
// A UTF-8 CSV separated by semicolons, tabs or bars, rewritten with commas (the app reads comma CSV only).
// Values that hold a comma (an address) are quoted so they stay one value; decimal commas become points (above).
// force: the separator the user chose when the file could be read two ways.
export async function toCommaCsv(file, force = null) {
  const head = await file.slice(0, Math.min(file.size, 256 * 1024)).text();
  const d = force ?? csvSeparator(head);
  if (d === ',') return file;
  const text = await file.text(), out = [], decimal = decimalCommaColumns(text, d);
  let row = [];
  const opened = scanCsv(text, d, (value, col, at, wasQuoted) => {
    let field = value;
    if (at > 0 && decimal.has(col)) {
      const v = value.trim();
      if (POINT_GROUPED.test(v)) field = v.replaceAll('.', '').replace(',', '.');
      else if (COMMA_DECIMAL.test(v)) field = v.replace(',', '.');
    }
    row.push(wasQuoted || /[",\n\r]/.test(field) ? '"' + field.replace(/"/g, '""') + '"' : field);
  }, () => { out.push(row.join(',')); row = []; });
  const made = new File([out.join('\n') + '\n'], file.name, { type: 'text/csv' });
  // A quote that was opened and never closed swallowed the rest of the file into one value: say which line.
  if (opened) made.openQuoteLine = opened;
  if (decimal.size) made.decimalColumns = decimal.size;
  return made;
}
