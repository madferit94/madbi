// REA-144: one label for the editor's save state. `submitted` is the text sent by
// the save in progress (null when idle), so edits made after the save started are
// not reported as part of it.
export function saveStatusText({ saving, submitted, draft, saved }) {
  if (saving) {
    return submitted !== null && draft !== submitted
      ? '저장 중 · 저장을 시작한 뒤 고친 내용은 아직 저장되지 않음'
      : '저장 중';
  }
  return draft !== saved ? '저장 전 · 마지막 저장 내용과 다름' : '저장됨';
}
