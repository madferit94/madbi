export const weeklyHorizon = 4;
export const planFields = ['time_column_index', 'value_column_index', 'horizon'];

export function validPlan(plan, columnCount = Infinity) {
  const indices = [plan?.time_column_index, plan?.value_column_index];
  return indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < columnCount) &&
    indices[0] !== indices[1] && plan.horizon === weeklyHorizon;
}

export function draftPlan(draft) {
  return { time_column_index: draft.time_column?.index, value_column_index: draft.value_column?.index, horizon: draft.horizon };
}
