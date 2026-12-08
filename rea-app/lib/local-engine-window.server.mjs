import { weeklyHorizon } from './local-forecast-plan.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { readMatchedDispatch, readSpecialistRecord } from './read-specialist-input.server.mjs';
import { snapshotUnsentRequest } from './time-series-response.mjs';
import { runSpecialistForecast, createForecastRunStore } from './specialist-forecast-service.server.mjs';
import { forecastWindowSeries } from './forecast-window.mjs';

function infer(root, observed) {
  const document = { format: 'weekly-sales@1', history: observed.map(({date, value}) => ({week: date, value: String(value)})) };
  return new Promise((resolve, reject) => {
    const child = execFile(join(root, 'forecast_v1/.local/venv/bin/python'), [
      '-I', '-B', join(process.cwd(), 'lib/timestral-local.py'), root,
    ], { timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) return reject(error);
      try { resolve(JSON.parse(stdout)); } catch (parseError) { reject(parseError); }
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify(document));
  });
}

const key = r => JSON.stringify([r.id, r.analysis_id, r.source_id, r.input_version, r.result_cell_id ?? null]);

// One trusted producer and its prepare reader share a process. No client registration.
export function createLocalEngineWindow(inferModel = infer) {
  const completed = new Map();
  const runs = createForecastRunStore();
  return {
    read(request) {
      const entry = completed.get(key(request));
      return entry && forecastWindowSeries(request, entry) ? structuredClone(entry) : null;
    },
    async run(request, { readDispatch, readReply, readSeries, engineRoot } = {}) {
      const original = snapshotUnsentRequest(request);
      if (!original || !engineRoot || !isAbsolute(engineRoot) || typeof readReply !== 'function' ||
          typeof readSeries !== 'function') return { status: 'hold' };
      const matched = await readMatchedDispatch(original, readDispatch);
      if (!matched) return { status: 'hold' };
      const response = await readSpecialistRecord(readReply, Object.freeze(matched.identity));
      if (!response) return { status: 'hold' };
      const reply = { ...response };
      const { dispatch } = matched;
      // The specialist approves these exact columns and horizon in the fixed weekly input.
      const fields = ['time_column_index', 'value_column_index', 'horizon', 'unit'];
      if (![reply.time_column_index, reply.value_column_index].every(i => Number.isSafeInteger(i) && i >= 0) ||
          reply.time_column_index === reply.value_column_index || reply.horizon !== weeklyHorizon ||
          fields.some(k => reply[k] !== dispatch[k])) return { status: 'hold' };
      try {
        const decision = await runSpecialistForecast(original, dispatch, reply, async run => {
          const input = structuredClone(await readSeries(run, { time_column_index: reply.time_column_index, value_column_index: reply.value_column_index, horizon: reply.horizon, unit: reply.unit }));
          if (!input || ['request_id','analysis_id','source_id','input_version','result_cell_id','response_id'].some(k => input[k] !== run[k]) ||
              fields.some(k => input[k] !== reply[k]) || !Array.isArray(input.observed) || input.observed.length < 64 ||
              input.observed.length > 32768 || !input.observed.every(p => Number.isFinite(p?.value)) ||
              typeof input.unit !== 'string' || !input.unit.trim()) return null;
          const model = await inferModel(engineRoot, input.observed);
          const last = Date.parse(input.observed.at(-1).date);
          if (model.kind !== 'model' || model.future?.length !== weeklyHorizon || !model.future.every((p, i) =>
            Date.parse(p.week) === last + (i + 1) * 604800000 && typeof p.p50 === 'string' && p.p50.trim() !== '' && Number.isFinite(Number(p.p50)))) return null;
          const needsInterval = inferModel === infer || model.future.some(p => 'p10' in p || 'p90' in p);
          const forecast = model.future.map(p => {
            const point = {date:p.week, value:Number(p.p50)};
            if (needsInterval) {
              if (![p.p10,p.p90].every(n => typeof n === 'string' && n.trim() && Number.isFinite(Number(n)))) return null;
              point.p10 = Number(p.p10);
              point.p90 = Number(p.p90);
              if (point.p10 > point.value || point.value > point.p90) return null;
            }
            return point;
          });
          if (forecast.includes(null)) return null;
          return { ...run, result_id: randomUUID(), kind: 'engine_result', status: 'completed',
            model: model.source, quantile: 0.5, unit: input.unit, observed: input.observed.map(({date,value}) => ({date,value})),
            forecast };
        }, runs);
        if (decision.status !== 'eligible') return { status: 'hold' };
        const evidence = decision.forecastEvidence;
        if (!evidence) return { status: 'hold' };
        completed.set(key(original), {
          ...evidence,
          engineProvenance: {
            resultId: decision.result_id,
            runId: decision.engine_run_id,
            method: inferModel === infer ? 'local-python' : 'injected-function',
          },
        });
        return { status: 'eligible', result_id: decision.result_id, engine_run_id: decision.engine_run_id };
      } catch (error) { return { status: 'hold', reason: 'engine_unavailable', cause: error.name }; }
    },
  };
}

const ownerKey = Symbol.for('rea.local-engine-window.v1');
export const localEngineWindow = globalThis[ownerKey] ??= createLocalEngineWindow();
