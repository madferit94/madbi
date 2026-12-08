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
