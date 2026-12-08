// Keep ordering information only while requests for this SQL cell overlap.
const pending = globalThis[Symbol.for('rea.sql-result-order.v1')] ??= new Map();
export async function latestSqlResult(analysisId,cellId,run) {
  const key=JSON.stringify([analysisId,cellId]);
  const group=pending.get(key) ?? {started:0,latest:0,active:0};
  pending.set(key,group);
  const order=++group.started;
  group.active++;
  try {
    return await run(publish=>{
      if (order<group.latest) return false;
      publish();
      group.latest=order;
      return true;
    });
  } finally {
    if (--group.active===0) pending.delete(key);
  }
}
