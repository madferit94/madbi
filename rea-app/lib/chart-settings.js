export const frequencyChartType = 'horizontal-frequency';

export function matchesChart(settings, source, version) {
  return Boolean(settings && source && version &&
    settings.type === frequencyChartType && settings.sourceId === source.id &&
    settings.version === version && Number.isInteger(settings.column) &&
    settings.column >= 0 && settings.column < source.columns.length &&
    settings.name === source.columns[settings.column]);
}

export const pairCountType = 'observed-pair-count';

export function normalizeSettings(kind, input) {
  const { sourceId, version, type } = input ?? {};
  if (typeof sourceId !== 'string' || typeof version !== 'string' || !version) return null;
  const validAxis = axis => Number.isSafeInteger(axis?.column) && axis.column >= 0 && typeof axis.name === 'string';
  if (kind === 'chart' && type === frequencyChartType && validAxis(input)) {
    return { sourceId, version, column: input.column, name: input.name, type };
  }
  const axes = input?.axes;
  if (kind !== 'pivot' || type !== pairCountType || !Array.isArray(axes) || axes.length !== 2 ||
      !axes.every(validAxis) || axes[0].column === axes[1].column) return null;
  return { sourceId, version, axes: axes.map(({ column, name }) => ({ column, name })), type };
}

export function matchesSettings(kind, settings, source, version) {
  if (kind === 'chart') return matchesChart(settings, source, version);
  return Boolean(kind === 'pivot' && normalizeSettings(kind, settings) && source &&
    settings.sourceId === source.id && settings.version === version &&
    settings.axes.every(({ column, name }) => source.columns[column] === name));
}
