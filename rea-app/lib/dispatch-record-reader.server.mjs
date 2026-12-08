// Only the trusted dispatch owner may supply this collection. No default store.
export function createDispatchRecordReader(records) {
  if (!Array.isArray(records)) return undefined;
  return key => {
    let match = null;
    for (const row of records) {
      if (!row || row.request_id !== key.request_id || row.input_version !== key.input_version ||
          row.analysis_id !== key.analysis_id || row.source_id !== key.source_id) continue;
      if (match) return null;
      match = row;
    }
    return match;
  };
}
