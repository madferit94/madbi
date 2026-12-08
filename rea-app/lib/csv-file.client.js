// Browser side: a picked or dropped CSV as UTF-8 without a BOM (Excel's Korean
// CSVs are often CP949/EUC-KR, UTF-16, or UTF-8 with a BOM). Returns the file to upload.
export async function toUtf8Csv(file) {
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
