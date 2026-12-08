import { requestAccountConnection } from './account-connection.mjs';

const unavailable = () => ({ status: 'unavailable' });
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function projectModel(row) {
  if (!nonempty(row?.model) || !nonempty(row.id) || !nonempty(row.displayName) ||
      typeof row.isDefault !== 'boolean' || !nonempty(row.defaultReasoningEffort) ||
      !Array.isArray(row.supportedReasoningEfforts)) return null;
  const efforts = row.supportedReasoningEfforts.map(option => option?.reasoningEffort);
  if (!efforts.every(nonempty)) return null;
  return {
    id: row.id, model: row.model, displayName: row.displayName, isDefault: row.isDefault,
    defaultReasoningEffort: row.defaultReasoningEffort, supportedReasoningEfforts: efforts,
  };
}

// The server owner supplies one initialized, post-login-verified session and
// invalidates isCurrent() on replacement. No partial catalog is published.
export async function readSessionModelSettings(session) {
  try {
    if (!session?.isCurrent()) return unavailable();
    const { config } = await session.request('config/read', { includeLayers: false });
    if (!config || typeof config !== 'object' || Array.isArray(config)) return unavailable();
    const model = config.model ?? null;
    const reasoningEffort = config.model_reasoning_effort ?? null;
    if ((model !== null && !nonempty(model)) ||
        (reasoningEffort !== null && !nonempty(reasoningEffort))) return unavailable();

    const models = [];
    const ids = new Set();
    const cursors = new Set();
    let cursor;
    for (let page = 0; page < 4 && session.isCurrent(); page++) {
      const params = { includeHidden: false };
      if (cursor !== undefined) params.cursor = cursor;
      const { data, nextCursor } = await session.request('model/list', params);
      if (!session.isCurrent() || !Array.isArray(data)) return unavailable();
      for (const row of data) {
        if (row?.hidden === true) continue;
        if (row?.hidden !== false) return unavailable();
        const item = projectModel(row);
        if (!item || ids.has(item.id)) return unavailable();
        ids.add(item.id);
        models.push(item);
      }
      if (nextCursor == null) return { status: 'read', configured: { model, reasoningEffort }, models };
      if (!nonempty(nextCursor) || cursors.has(nextCursor)) return unavailable();
      cursors.add(nextCursor);
      cursor = nextCursor;
    }
  } catch {
    // Errors can contain session or configuration details.
  }
  return unavailable();
}

// Future product entry. Policy evaluation precedes acquisition, including reads.
export async function readOfficialCodexModelSettings(getVerifiedSession) {
  const policy = requestAccountConnection('codex');
  if (policy.status !== 'approved') return policy;
  try {
    return await readSessionModelSettings(await getVerifiedSession());
  } catch {
    return unavailable();
  }
}
