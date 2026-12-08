// The UUID breaks ties when both placement and creation time match.
const previewOrder = 'a.preview_position ASC NULLS LAST, t.created_at ASC, t.id ASC';
const previewRows = `
  FROM text_cells t JOIN app_cells a ON a.cell_id = t.id
  WHERE t.analysis_id = ? AND t.kind IN ('text', 'chart', 'pivot')
`;

export const previewQuery = `
  SELECT t.id::VARCHAR AS id, t.kind, t.content ${previewRows} ORDER BY ${previewOrder}
`;

export const previewOrderQuery = `
  SELECT list(t.id::VARCHAR ORDER BY ${previewOrder}) ${previewRows}
`;
