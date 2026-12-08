import process from 'node:process';

const capacity = 2;
const slots = Symbol.for('rea-app.python-row-count.slots');

export async function withPythonSlot(run) {
  process[slots] ??= 0;
  if (process[slots] >= capacity) return null;
  process[slots]++;
  try {
    return await run();
  } finally {
    process[slots]--;
  }
}
