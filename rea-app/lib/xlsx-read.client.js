// Browser side: read an .xlsx workbook without any library. An .xlsx file is a zip of
// XML parts; this reads the sheet list, shared strings and number formats, and turns
// one sheet into CSV text (dates as YYYY-MM-DD) for the normal CSV upload path.
// Nothing leaves this Mac. Old binary .xls files are not supported.
const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);

async function unzip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) if (u32(view, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw Error('엑셀(.xlsx) 파일 형식이 아닙니다.');
  const count = u16(view, end + 10); let at = u32(view, end + 16);
  if (count === 0xFFFF || at === 0xFFFFFFFF) throw Error('파일이 너무 커서 읽을 수 없습니다(4GB 이상 형식). CSV로 저장해 올려 주세요.');
  const names = new TextDecoder();
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(view, at) !== 0x02014b50) break;
    const method = u16(view, at + 10), size = u32(view, at + 20), nameLen = u16(view, at + 28), extra = u16(view, at + 30), comment = u16(view, at + 32), local = u32(view, at + 42);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    entries.set(name, { method, size, local });
    at += 46 + nameLen + extra + comment;
  }
  return async name => {
    const e = entries.get(name) ?? entries.get(name.replace(/^\//, ''));
    if (!e) return null;
    const start = e.local + 30 + u16(view, e.local + 26) + u16(view, e.local + 28), data = bytes.subarray(start, start + e.size);
    if (e.method === 0) return new TextDecoder().decode(data);
    if (e.method !== 8) throw Error('지원하지 않는 압축 방식의 엑셀 파일입니다.');
    if (typeof DecompressionStream === 'undefined') throw Error('이 화면에서는 엑셀 파일을 풀 수 없습니다. CSV로 저장해 올려 주세요.');
    return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}
const xml = text => new DOMParser().parseFromString(text, 'application/xml');
const all = (node, tag) => [...node.getElementsByTagName(tag)];

// Number formats that mean a date or time (built-in ids, or a custom code with y/m/d/h/s).
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateCode = code => /[ymdhs]/i.test(String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^general$/i.test(code);
const pad = n => String(n).padStart(2, '0');
function serialToText(serial, date1904) {
  const days = Math.floor(serial), ms = Math.round((serial - days) * 86400000);
  const base = Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30);
  const d = new Date(base + days * 86400000 + ms);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (days === 0 && ms) return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return ms ? `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : date;
}
const column = ref => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; };
const number = v => { const n = Number(v); return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : String(v); };

// → { sheets: [name…], read(name) → { columns, rows } }
export async function openWorkbook(file) {
  const part = await unzip(await file.arrayBuffer());
  const book = await part('xl/workbook.xml');
  if (!book) throw Error('엑셀(.xlsx) 파일 형식이 아닙니다.');
  const bookDoc = xml(book), rels = xml(await part('xl/_rels/workbook.xml.rels') ?? '<r/>');
  const target = new Map(all(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const date1904 = all(bookDoc, 'workbookPr')[0]?.getAttribute('date1904') === '1';
  const sheets = all(bookDoc, 'sheet').filter(s => (s.getAttribute('state') ?? 'visible') === 'visible').map(s => {
    const t = target.get(s.getAttribute('r:id')) ?? ''; return { name: s.getAttribute('name'), path: t.startsWith('/') ? t.slice(1) : 'xl/' + t }; });
  if (!sheets.length) throw Error('가져올 수 있는 표시 시트가 없습니다.');
  const sharedText = await part('xl/sharedStrings.xml');
  const shared = sharedText ? all(xml(sharedText), 'si').map(si => all(si, 't').filter(t => t.parentNode.nodeName !== 'rPh').map(t => t.textContent).join('')) : [];
  const stylesText = await part('xl/styles.xml');
  let dateStyle = [];
  if (stylesText) { const doc = xml(stylesText);
    const custom = new Map(all(doc, 'numFmt').map(f => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode')]));
    const xfs = all(doc, 'cellXfs')[0];
    dateStyle = xfs ? all(xfs, 'xf').map(x => { const id = Number(x.getAttribute('numFmtId')); return DATE_IDS.has(id) || (custom.has(id) && isDateCode(custom.get(id))); }) : []; }
  return { sheets: sheets.map(s => s.name),
    async read(name) {
      const sheet = sheets.find(s => s.name === name) ?? sheets[0];
      const text = await part(sheet.path);
      if (!text) throw Error(`‘${sheet.name}’ 시트를 읽지 못했습니다.`);
      const grid = [];
      for (const row of all(xml(text), 'row')) {
        const line = []; let next = 0;
        for (const c of all(row, 'c')) {
          const ref = c.getAttribute('r'), at = ref ? column(ref) : next; next = at + 1;
          const type = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
          let value = '';
          if (type === 's') value = shared[Number(v)] ?? '';
          else if (type === 'inlineStr') value = all(c, 't').map(t => t.textContent).join('');
          else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
          else if (type === 'str') value = v;
          else if (type === 'e') value = '';
          else if (v !== '') value = dateStyle[Number(c.getAttribute('s') ?? -1)] && Number.isFinite(Number(v)) ? serialToText(Number(v), date1904) : number(v);
          line[at] = value;
        }
        const index = Number(row.getAttribute('r')); grid[Number.isFinite(index) && index > 0 ? index - 1 : grid.length] = line;
      }
      // Drop empty rows and the empty columns on the right; the first row left is the header.
      const filled = [...grid].filter(r => r && r.some(v => v !== undefined && String(v).trim() !== ''));
      if (!filled.length) throw Error(`‘${sheet.name}’ 시트가 비어 있습니다.`);
      const width = Math.max(...filled.map(r => { let w = r.length; while (w > 0 && (r[w - 1] === undefined || String(r[w - 1]).trim() === '')) w--; return w; }));
      const rows = filled.map(r => Array.from({ length: width }, (_, i) => r[i] ?? ''));
      const columns = rows[0].map((h, i) => String(h).trim() || `열${i + 1}`);
      return { sheet: sheet.name, columns, rows: rows.slice(1) };
    } };
}
const cell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; };
// One sheet as a CSV File the normal upload path accepts.
export async function sheetToCsvFile(workbook, sheetName, fileName) {
  const { sheet, columns, rows } = await workbook.read(sheetName);
  const text = [columns, ...rows].map(r => r.map(cell).join(',')).join('\n') + '\n';
  const base = fileName.replace(/\.xlsx$/i, '').replace(/[\/\\\u0000-\u001f]/g, ' ').slice(0, 80);
  return new File([text], workbook.sheets.length > 1 ? `${base} - ${sheet}.csv` : `${base}.csv`, { type: 'text/csv' });
}
