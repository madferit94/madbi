export const maxBytes = 512 * 1024;
export const maxRows = 5000;
export const maxColumns = 100;
export const maxCells = 20000;
export const csvOptions = {
  delimiter: ',',
  record_delimiter: ['\r\n', '\n', '\r'],
  skip_empty_lines: true,
};
// Larger CSVs are kept as the original file and analysed with DuckDB / the AI
// analysis only (the rule-based quick calculations need the in-memory form).
export const maxLargeBytes = 200 * 1024 * 1024;
export const largePreviewRows = 200;
// Wide tables (surveys, sensor exports) go through the original-file path: up to this many columns.
export const maxLargeColumns = 1000;
// Column names as DuckDB's read_csv gives them on the original-file path, so a small and a large file name columns alike:
// an empty name becomes column0, column1 … (zero-padded to the widest number), a repeated name gets _1, _2 … (case ignored).
// Without this an unnamed column (pandas' index, a trailing comma) left a small table that no query could read.
export function tableColumnNames(names) {
  const width = String(Math.max(0, names.length - 1)).length, seen = new Map();
  return names.map((raw, i) => {
    let name = String(raw ?? '');
    if (!name.trim()) name = 'column' + String(i).padStart(width, '0');
    const key = name.toLowerCase();
    if (seen.has(key)) {
      let k = seen.get(key), next;
      do { k++; next = `${name}_${k}`; } while (seen.has(next.toLowerCase()));
      seen.set(key, k); name = next;
    }
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), 0);
    return name;
  });
}
