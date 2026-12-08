const nonempty = value => typeof value === 'string' && value.trim().length > 0;

// The caller supplies observations from the account owner and catalog owner.
// A login-start decision alone does not satisfy either contract.
export function providerModelOptions(providerId, authentication, catalog) {
  if (!nonempty(providerId) || authentication?.providerId !== providerId ||
      authentication.status !== 'verified' || !nonempty(authentication.sessionId)) {
    return { authenticated: false, models: null };
  }
  if (catalog?.providerId !== providerId || catalog.sessionId !== authentication.sessionId ||
      catalog.status !== 'read' || !Array.isArray(catalog.models)) {
    return { authenticated: true, models: null };
  }
  const ids = new Set();
  const models = [];
  for (const row of catalog.models) {
    if (!nonempty(row?.id) || !nonempty(row.displayName) || ids.has(row.id)) {
      return { authenticated: true, models: null };
    }
    ids.add(row.id);
    models.push({ id: row.id, displayName: row.displayName });
  }
  return { authenticated: true, models };
}

export function listedModelId(models, id) {
  return models?.some(model => model.id === id) ? id : '';
}
