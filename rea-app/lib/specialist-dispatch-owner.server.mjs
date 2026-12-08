import { createDispatchRecordReader } from './dispatch-record-reader.server.mjs';
import { planFields, validPlan } from './local-forecast-plan.mjs';
import { waitForProvider } from './result-question-provider.server.mjs';
import { matchSpecialistInput, snapshotUnsentRequest } from './time-series-response.mjs';

const present = value => typeof value === 'string' && value.trim().length > 0;

// Private to one trusted sender instance. Only readDispatch belongs in the forecast caller.
export function createSpecialistDispatchOwner(send) {
  const records = [];
  const findRecord = createDispatchRecordReader(records);
  const attempts = new Map();
  function readDispatch(key) {
    const row = findRecord(key);
    if (!row) return null;
    for (const field of ['result_cell_id', 'session_id']) {
      if (Object.hasOwn(key, field) && key[field] !== row[field]) return null;
    }
    return row;
  }

  async function dispatch(request, target) {
    if (typeof send !== 'function') return {status:'unsent', reason:'sender_unconfigured'};
    const row = snapshotUnsentRequest(request);
    if (!row?.result_cell_id || !validPlan(row) || !present(target?.unit) ||
        !present(target.session_id) || !present(target.chat_session_id) || target.session_id === target.chat_session_id) {
      return {status:'unsent', reason:'invalid_dispatch'};
    }
    const packet = Object.freeze({request_id:row.id, analysis_id:row.analysis_id, source_id:row.source_id,
      input_version:row.input_version, result_cell_id:row.result_cell_id,
      ...Object.fromEntries(planFields.map(field => [field, row[field]])), unit:target.unit,
      role:'time_series_specialist', session_id:target.session_id, chat_session_id:target.chat_session_id});
    const id = JSON.stringify([row.id, row.analysis_id, row.source_id, row.input_version]);
    const previous = attempts.get(id);
    if (previous) {
      if (!Object.keys(packet).every(field => packet[field] === previous.packet[field])) {
        return {status:'unsent', reason:'conflicting_dispatch'};
      }
      return previous.outcome;
    }

    // Reserve before invoking the sender, including when it calls back synchronously.
    const outcome = Promise.resolve().then(async () => {
      try {
        const receipt = await waitForProvider(() => send(packet));
        if (!receipt || !Object.keys(packet).every(field => receipt[field] === packet[field])) return {status:'unconfirmed'};
        if (receipt.status === 'unsent') return {status:'unsent', reason:'sender_unsent'};
        if (receipt.status !== 'sent' || !present(receipt.receipt_id)) return {status:'unconfirmed'};
        const record = Object.freeze({...packet, status:'connected', receipt_id:receipt.receipt_id});
        if (!matchSpecialistInput(row, record)) return {status:'unconfirmed'};
        records.push(record);
        return {status:'sent', receipt_id:record.receipt_id};
      } catch { return {status:'unconfirmed'}; }
    });
    attempts.set(id, {packet, outcome});
    return outcome;
  }

  return Object.freeze({dispatch, readDispatch});
}
