import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readRun, listRuns, readParams, refsFor, loadTable, fullResult } from './analysis-agent.server.mjs';
import { literal } from './analysis-engine.server.mjs';

// Files the user saves from an analysis: a cell's SQL, a cell's Python
// reproduction script, or a dashboard snapshot as one HTML file.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exportsDir = id => path.resolve('.data/exports', id);
// One line each: titles/questions can contain newlines, which in a # comment
// would otherwise become executable lines of the exported script.
const oneLine = t => String(t ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
// This Mac's local time with its offset (e.g. 2026-12-01 06:12 (UTC+09:00)); ISO/UTC read as the previous evening in Korea.
export function localStamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0'), off = -date.getTimezoneOffset();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}` +
    ` (UTC${off >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)})`;
}
const header = (run, source) => [`MadBI 분석 셀: ${run.title}`, `질문: ${run.question}`, `원본: ${source?.name ?? run.sourceId} (${run.rows}행)`,
  `내보낸 시각: ${localStamp()}`].map(oneLine);

function sqlFile(run, source, params) {
  const lines = header(run, source).map(l => '-- ' + l.replace(/\n/g, ' '));
  if (params.length) lines.push('-- 파라미터(내보낼 때 값으로 바꿔 넣음): ' + params.map(p => `${p.name}=${p.value}`).join(', '));
  lines.push('-- 첫 단계는 원본 표 data, 다음 단계는 직전 결과 prev를 읽습니다. cell_NN은 앞 셀 결과입니다.', '');
  for (const [i, step] of run.steps.entries()) {
    lines.push(`-- ${i + 1}단계 (${step.language === 'sql' ? 'SQL' : 'Python'}) ${step.purpose ?? ''}`);
    if (step.language === 'sql') {
      let code = step.code;
      for (const p of params) code = code.replace(new RegExp(`\\{\\{\\s*${p.name}\\s*\\}\\}`, 'g'), () => literal(p));
      lines.push(code.trim().replace(/;?\s*$/, ';'), '');
    } else lines.push('/* Python 단계 — Python 재현 스크립트로 실행합니다:', step.code.replace(/\*\//g, '* /'), '*/', '');
  }
  return lines.join('\n');
}

function pythonFile(run, source, params, cells) {
  const used = Object.fromEntries(Object.entries(cells).filter(([name]) => run.steps.some(s => s.code.includes(name))));
  const py = JSON.stringify;
  return `# ${header(run, source).join('\n# ')}
#
# 같은 계산을 이 Mac 밖에서도 다시 실행하는 스크립트입니다.
# 준비: pip install duckdb pandas
# 실행: python3 이_파일.py 원본.csv
import json, math, sys
import duckdb, pandas as pd, numpy as np

PARAMS = json.loads(${py(JSON.stringify(Object.fromEntries(params.map(p => [p.name, { type: p.type, value: p.value }]))))})
CELLS = json.loads(${py(JSON.stringify(used))})   # 앞 셀 결과(내보낼 때의 값)
STEPS = json.loads(${py(JSON.stringify(run.steps.map(s => ({ language: s.language, code: s.code }))))})

def literal(p):
    if p["type"] == "number": return str(p["value"])
    if p["type"] == "date": return "DATE '%s'" % p["value"]
    return "'" + str(p["value"]).replace("'", "''") + "'"

def substitute(code):
    import re
    return re.sub(r"\\{\\{\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}", lambda m: literal(PARAMS[m.group(1)]), code)

${APP_RULES_PY}
con = duckdb.connect()
con.execute("CREATE TABLE data AS SELECT * FROM read_csv(?, header = true, sample_size = -1)", [sys.argv[1]])
for name, table in CELLS.items():
    con.register(name, pd.DataFrame(table["rows"], columns=table["columns"]))
current = None
for i, step in enumerate(STEPS):
    if step["language"] == "sql":
        if current is not None and i > 0:
            con.register("prev", current)
        current = con.execute(substitute(step["code"])).df()
    else:
        frame = as_app(current if current is not None else con.execute("SELECT * FROM data").df())
        scope = {"df": frame, "rows": frame.to_dict("records"), "columns": list(frame.columns), "data": frame.to_dict("records"),
                 "pd": pd, "np": np, "math": math, "params": {k: param_value(v) for k, v in PARAMS.items()},
                 "cells": {k: [dict(zip(v["columns"], r)) for r in v["rows"]] for k, v in CELLS.items()}, "result": None}
        exec(step["code"], scope)
        current = to_frame(scope["result"])
print(current.to_string(index=False))
`;
}

// The app's Python runner rules, so scripts compute what the app computed:
// results become tables the same way, whole-number params stay integers,
// and dates reach Python code as text (as they do in the app).
const APP_RULES_PY = `def to_frame(result):
    if isinstance(result, pd.Series): result = result.reset_index()
    if isinstance(result, pd.DataFrame):
        return result.reset_index() if not isinstance(result.index, pd.RangeIndex) else result
    if isinstance(result, dict) and "columns" in result and "rows" in result:
        return pd.DataFrame(result["rows"], columns=result["columns"])
    return pd.DataFrame(result)

def as_app(frame):
    out = frame.copy()
    for c in out.columns:
        if pd.api.types.is_datetime64_any_dtype(out[c]):
            v = out[c].dropna()
            fmt = "%Y-%m-%d" if len(v) == 0 or (v.dt.normalize() == v).all() else "%Y-%m-%d %H:%M:%S"
            out[c] = out[c].dt.strftime(fmt).where(out[c].notna(), None)
    return out

def param_value(v):
    if v["type"] == "number":
        x = float(v["value"])
        return int(x) if x.is_integer() else x
    return v["value"]
`;

// Same text normalisation as the app's loader: 12,000 → number, 2026.11.01 → date.
const NORMALIZE_PY = `def normalize(con, table):
    import re
    cols = con.execute(f"DESCRIBE {table}").fetchall()
    for name, typ, *_ in cols:
        if typ != "VARCHAR": continue
        q = '"' + name.replace('"', '""') + '"'
        num, has_comma, has_dot, dated = con.execute(
            f"SELECT bool_and({q} IS NULL OR regexp_full_match(trim({q}), '[+-]?(\\\\d{{1,3}}(,\\\\d{{3}})+|\\\\d+)(\\\\.\\\\d+)?')), bool_or(contains({q}, ',')), bool_or(contains({q}, '.')),"
            f" bool_and({q} IS NULL OR regexp_full_match(trim({q}), '\\\\d{{4}}[./]\\\\d{{1,2}}[./]\\\\d{{1,2}}\\\\.?')) FROM {table}").fetchone()
        if num and has_comma:
            t = "DOUBLE" if has_dot else "BIGINT"
            con.execute(f"ALTER TABLE {table} ALTER {q} TYPE {t} USING TRY_CAST(REPLACE(trim({q}), ',', '') AS {t})")
        elif dated:
            con.execute(f"ALTER TABLE {table} ALTER {q} TYPE DATE USING TRY_CAST(regexp_replace(trim({q}), '^(\\\\d{{4}})[./](\\\\d{{1,2}})[./](\\\\d{{1,2}})\\\\.?$', '\\\\1-\\\\2-\\\\3') AS DATE)")
`;

// The whole notebook as one script: every cell recomputed in order from the CSV
// (cell_NN refer to the recomputed results, not saved copies).
function notebookFile(runs, source, params) {
  const py = JSON.stringify;
  const posName = i => 'cell_' + String(i + 1).padStart(2, '0');
  const isSaved = run => run.custom && run.specialistResult?.kind === 'custom' && !run.steps?.length && run.result?.columns?.length;
  const cells = runs.map((run, i) => ({ run, name: posName(i) })).filter(c => c.run.kind !== 'note' && (c.run.steps?.length || isSaved(c.run)));
  const book = cells.map(({ run, name }) => {
    // A specialist cell is not recomputed: its table as MadBI saved it stands in, with the validation line.
    if (isSaved(run)) { const v = run.specialistResult.validation;
      return { name, title: run.title, specialist: run.specialistResult.name, steps: [], alias: {}, saved: { columns: run.result.columns, rows: run.result.rows },
        check: v ? `검증 ${v.passed === true ? '통과' : v.passed === false ? '미달' : '미판정'} · ${oneLine(v.label)}: ${oneLine(v.value)}` : '' }; }
    const alias = Object.fromEntries(Object.entries(refsFor(runs, run, run.steps)).map(([ref, id]) => [ref, posName(runs.findIndex(r => r.id === id))])
      .filter(([ref, now]) => ref !== now));
    return { name, title: run.title, question: run.question, specialist: run.specialist?.name ?? null, alias,
      steps: run.steps.map(s => ({ language: s.language, code: s.code })) }; });
  return `# MadBI 노트북 전체 재현 스크립트
# 원본: ${oneLine(source?.name ?? '')} · 셀 ${book.length}개 · 내보낸 시각 ${localStamp()}
# 셀을 순서대로 원본 CSV에서 다시 계산합니다(cell_NN은 다시 계산한 앞 셀 결과).
# MAD 전문 에이전트 셀은 다시 계산하지 않고 MadBI에 저장된 표를 그대로 싣습니다(그 표를 읽는 뒤 셀은 이 표로 실행).
# Timestral·이상치·통계 검정 결과는 포함하지 않고 그 셀의 SQL/Python만 재현합니다.
# 준비: pip install duckdb pandas
# 실행: python3 이_파일.py 원본.csv [결과를_저장할_폴더]
import json, math, os, re, sys
import duckdb, pandas as pd, numpy as np

PARAMS = json.loads(${py(JSON.stringify(Object.fromEntries(params.map(p => [p.name, { type: p.type, value: p.value }]))))})
NOTEBOOK = json.loads(${py(JSON.stringify(book))})

def literal(p):
    if p["type"] == "number": return str(p["value"])
    if p["type"] == "date": return "DATE '%s'" % p["value"]
    return "'" + str(p["value"]).replace("'", "''") + "'"

def substitute(code):
    return re.sub(r"\\{\\{\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}", lambda m: literal(PARAMS[m.group(1)]), code)

${NORMALIZE_PY}
${APP_RULES_PY}
con = duckdb.connect()
con.execute("CREATE TABLE data AS SELECT * FROM read_csv(?, header = true, sample_size = -1)", [sys.argv[1]])
normalize(con, "data")
out_dir = sys.argv[2] if len(sys.argv) > 2 else None
if out_dir: os.makedirs(out_dir, exist_ok=True)
results = {}
for cell in NOTEBOOK:
    if cell.get("saved"):
        current = pd.DataFrame(cell["saved"]["rows"], columns=cell["saved"]["columns"])
        results[cell["name"]] = current
        print("== %s · %s (MadBI에 저장된 전문 에이전트 결과, 다시 계산하지 않음)" % (cell["name"], cell["title"]))
        if cell.get("check"): print(cell["check"])
        print(current.head(20).to_string(index=False)); print()
        if out_dir: current.to_csv(os.path.join(out_dir, cell["name"] + ".csv"), index=False)
        continue
    current = None
    # cell_NN names in this cell's code mean the cells recorded when it ran (by id).
    available = dict(results)
    for name, target in cell.get("alias", {}).items():
        if target in results: available[name] = results[target]
    for i, step in enumerate(cell["steps"]):
        for name, frame in available.items():
            con.register(name, frame)
        if step["language"] == "sql":
            if current is not None and i > 0:
                con.register("prev", current)
            current = con.execute(substitute(step["code"])).df()
        else:
            frame = as_app(current if current is not None else con.execute("SELECT * FROM data").df())
            scope = {"df": frame, "rows": frame.to_dict("records"), "columns": list(frame.columns), "data": frame.to_dict("records"),
                     "pd": pd, "np": np, "math": math, "params": {k: param_value(v) for k, v in PARAMS.items()},
                     "cells": {k: as_app(f).to_dict("records") for k, f in available.items()}, "result": None}
            exec(step["code"], scope)
            current = to_frame(scope["result"])
    results[cell["name"]] = current
    print("== %s · %s (%d행)%s" % (cell["name"], cell["title"], len(current), " · 전문 에이전트: " + cell["specialist"] if cell["specialist"] else ""))
    print(current.head(20).to_string(index=False)); print()
    if out_dir: current.to_csv(os.path.join(out_dir, cell["name"] + ".csv"), index=False)
`;
}

// The same notebook as a Jupyter file: a setup cell (load the CSV, parameters, the app's
// loading rules), then for every MadBI cell a Markdown cell (title, question, reading) and a
// code cell whose steps recompute it. The saved result is attached as that cell's output.
// A custom specialist's saved result as Markdown: the notebook cannot re-run it, so it carries what MadBI stored.
function specialistMarkdown(run) {
  // Values are shown literally: Markdown and HTML marks in a value must not turn into formatting.
  const r = run.specialistResult, cell = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\\`*|\[\]])/g, '\\$1').replace(/\s*\n\s*/g, ' ');
  const grid = (columns, rows) => { const shown = rows.slice(0, 30);
    return [`| ${columns.map(cell).join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`, ...shown.map(row => `| ${columns.map((_, i) => cell(row[i])).join(' | ')} |`),
      ...(rows.length > shown.length ? ['', `(${rows.length}행 중 앞 ${shown.length}행)`] : [])].join('\n'); };
  const inputs = Object.entries(r.inputs ?? {}).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ');
  const out = [`**${cell(r.name ?? run.title)}**${r.version ? ` v${cell(r.version)}` : ''}${inputs ? ` — ${cell(inputs)}` : ''}`, '', '_MadBI에서 실행해 저장한 결과입니다(이 노트북에서 다시 계산하지 않음)._'];
  if (r.validation) out.push('', `**검증** ${r.validation.passed === true ? '통과' : r.validation.passed === false ? '미달' : '미판정'} · ${cell(r.validation.label)}: ${cell(r.validation.value)}${r.validation.baseline ? ` (${cell(r.validation.baseline)})` : ''}`);
  if (r.stats?.length) out.push('', ...r.stats.map(x => `- **${cell(x.label)}**: ${cell(x.value)}${x.note ? ` — ${cell(x.note)}` : ''}`));
  for (const t of [...(r.tables ?? []), ...(r.charts ?? [])]) if (t?.columns?.length && Array.isArray(t.rows)) out.push('', `### ${cell(t.title ?? '표')}`, '', grid(t.columns, t.rows));
  if (r.assumptions?.length) out.push('', '**가정**', ...r.assumptions.map(x => `- ${cell(x)}`));
  if (r.notes?.length) out.push('', '**주의**', ...r.notes.map(x => `- ${cell(x)}`));
  if (typeof run.specialistAnswer === 'string' && run.specialistAnswer.trim()) out.push('', '**해석**', '', run.specialistAnswer.trim());
  return out.join('\n');
}
function notebookIpynb(runs, source, params) {
  const posName = i => 'cell_' + String(i + 1).padStart(2, '0');
  const lines = text => String(text).split('\n').map((l, i, all) => i < all.length - 1 ? l + '\n' : l);
  let cellNo = 0; const cellId = () => 'madbi-' + String(++cellNo).padStart(3, '0');        // nbformat 4.5 needs an id on every cell
  const md = text => ({ cell_type: 'markdown', id: cellId(), metadata: {}, source: lines(text) });
  const code = (text, outputs = []) => ({ cell_type: 'code', execution_count: null, id: cellId(), metadata: {}, outputs, source: lines(text) });
  const table = result => {
    if (!result?.columns?.length) return [];
    const rows = result.rows.slice(0, 20);
    const esc = v => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    const html = '<p>MadBI에서 저장한 결과' + (result.rows.length > rows.length || result.truncated ? ` (앞 ${rows.length}행)` : '') + '</p><table><thead><tr>' +
      result.columns.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr>' + r.map(v => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    const plain = [result.columns.join('\t'), ...rows.map(r => r.map(v => v ?? '').join('\t'))].join('\n');
    return [{ output_type: 'display_data', metadata: {}, data: { 'text/html': lines(html), 'text/plain': lines(plain) } }];
  };
  const setup = [
    '# 준비: pip install duckdb pandas',
    'import json, math, os, re',
    'import duckdb, pandas as pd, numpy as np',
    '',
    `CSV_PATH = ${JSON.stringify(source?.name ?? '원본.csv')}  # 원본 CSV 경로로 바꾸세요`,
    `PARAMS = json.loads(${JSON.stringify(JSON.stringify(Object.fromEntries(params.map(p => [p.name, { type: p.type, value: p.value }]))))})`,
    '',
    'def literal(p):',
    '    if p["type"] == "number": return str(p["value"])',
    '    if p["type"] == "date": return "DATE \'%s\'" % p["value"]',
    '    return "\'" + str(p["value"]).replace("\'", "\'\'") + "\'"',
    '',
    'def substitute(sql):',
    '    return re.sub(r"\\{\\{\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}", lambda m: literal(PARAMS[m.group(1)]), sql)',
    '',
    NORMALIZE_PY, APP_RULES_PY,
    'con = duckdb.connect()',
    'con.execute("CREATE TABLE data AS SELECT * FROM read_csv(?, header = true, sample_size = -1)", [CSV_PATH])',
    'normalize(con, "data")',
    'results = {}',
    '',
    'def show(frame, rows=20):',
    '    # Display only: whole-number float columns (DuckDB sums) print without ".0". The values in results are unchanged.',
    '    view = frame.head(rows).copy()',
    '    for col in view.columns:',
    '        s = view[col]',
    '        if s.dtype.kind == "f" and s.notna().any() and (s.dropna() % 1 == 0).all() and s.abs().max() < 2**53: view[col] = s.astype("Int64")',
    '    return view',
    '',
    'def run_cell(name, steps, alias=None):',
    '    available = dict(results)',
    '    for ref, target in (alias or {}).items():',
    '        if target in results: available[ref] = results[target]',
    '    current = None',
    '    for i, (language, step) in enumerate(steps):',
    '        for ref, frame in available.items(): con.register(ref, frame)',
    '        if language == "sql":',
    '            if current is not None and i > 0: con.register("prev", current)',
    '            current = con.execute(substitute(step)).df()',
    '        else:',
    '            frame = as_app(current if current is not None else con.execute("SELECT * FROM data").df())',
    '            scope = {"df": frame, "rows": frame.to_dict("records"), "columns": list(frame.columns), "data": frame.to_dict("records"), "pd": pd, "np": np, "math": math,',
    '                     "params": {k: param_value(v) for k, v in PARAMS.items()}, "cells": {k: as_app(f).to_dict("records") for k, f in available.items()}, "result": None}',
    '            exec(step, scope)',
    '            current = to_frame(scope["result"])',
    '    results[name] = current',
    '    return current'].join('\n');
  const cells = [md(`# MadBI 분석 노트북\n원본: ${oneLine(source?.name ?? '')} · 내보낸 시각 ${localStamp()}\n\n각 셀은 원본 CSV에서 다시 계산합니다. 셀 아래 표는 MadBI에서 저장한 결과이며, 셀을 실행하면 새로 계산한 결과로 바뀝니다. MAD 전문 에이전트의 결과는 MadBI에서 저장한 값을 그대로 적어 두었고 노트북에서 다시 계산하지 않습니다(그 표를 읽는 뒤 셀은 저장된 표로 실행됩니다). Timestral·이상치·통계 검정 결과는 포함하지 않습니다.`), code(setup)];
  runs.forEach((run, i) => {
    const name = posName(i);
    if (run.kind === 'note') { cells.push(md(run.text ?? '')); return; }
    cells.push(md([`## 셀 ${name.slice(5)} · ${oneLine(run.title ?? '')}`, ...(run.question && !run.manual ? [`질문: ${oneLine(run.question)}`] : []), ...(run.answer ? ['', run.answer] : [])].join('\n')));
    if (run.custom && run.specialistResult?.kind === 'custom') {
      cells.push(md(specialistMarkdown(run)));
      // The saved table becomes cell_NN, so later cells that read this specialist's result still run here.
      if (!run.steps?.length && run.result?.columns?.length) cells.push(code(`# MadBI에 저장된 전문 에이전트 결과 표(다시 계산하지 않음)\n${name} = pd.DataFrame(json.loads(${JSON.stringify(JSON.stringify(run.result.rows))}), columns=json.loads(${JSON.stringify(JSON.stringify(run.result.columns))}))\nresults[${JSON.stringify(name)}] = ${name}\nshow(${name})`, table(run.result)));
    }
    if (!run.steps?.length) return;
    const alias = Object.fromEntries(Object.entries(refsFor(runs, run, run.steps)).map(([ref, id]) => [ref, posName(runs.findIndex(r => r.id === id))]).filter(([ref, now]) => ref !== now));
    // JSON string literals are valid Python string literals.
    const steps = run.steps.map(s => `    (${JSON.stringify(s.language)}, ${JSON.stringify(s.code)}),`).join('\n');
    cells.push(code(`${name} = run_cell(${JSON.stringify(name)}, [\n${steps}\n]${Object.keys(alias).length ? ', alias=' + JSON.stringify(alias) : ''})\nshow(${name})`, table(run.result)));
  });
  return JSON.stringify({ cells, metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' }, madbi: { exported: localStamp() } }, nbformat: 4, nbformat_minor: 5 }, null, 1);
}
export async function notebookIpynbExport(analysisId) {
  if (!uuid.test(analysisId)) return null;
  const runs = await listRuns(analysisId);
  if (!runs.length) return null;
  return notebookIpynb(runs, await loadTable(analysisId).catch(() => null), await readParams(analysisId));
}

export async function notebookExport(analysisId) {
  if (!uuid.test(analysisId)) return null;
  const runs = await listRuns(analysisId);
  if (!runs.some(r => r.steps?.length)) return null;
  return notebookFile(runs, await loadTable(analysisId).catch(() => null), await readParams(analysisId));
}

export async function cellExport(analysisId, runId, lang, { raw = false } = {}) {
  if (!uuid.test(analysisId) || !uuid.test(runId)) return null;
  if (lang === 'csv') { const full = await fullResult(analysisId, runId); return full ? { text: csvFile(full, { guard: !raw }), truncated: Boolean(full.truncated) } : null; }
  const run = await readRun(analysisId, runId);
  if (!run?.steps?.length) return null;
  const source = await loadTable(analysisId).catch(() => null);
  const params = await readParams(analysisId);
  if (lang === 'sql') return sqlFile(run, source, params);
  // Cells this one uses go into the script in full, not as the cut screen copy.
  const runs = await listRuns(analysisId), cells = {};
  for (const [name, id] of Object.entries(refsFor(runs, run, run.steps))) {
    const target = runs.find(r => r.id === id);
    if (!target?.result) continue;
    cells[name] = target.result.truncated ? (await fullResult(analysisId, id).catch(() => null)) ?? target.result : target.result;
  }
  return pythonFile(run, source, params, cells);
}

export async function saveDashboardHtml(analysisId, html) {
  if (!uuid.test(analysisId) || typeof html !== 'string' || html.length > 8_000_000 || !html.startsWith('<!doctype html>')) return null;
  const name = `dashboard-${randomBytes(8).toString('hex')}.html`;
  await mkdir(exportsDir(analysisId), { recursive: true });
  await writeFile(path.join(exportsDir(analysisId), name), html, { mode: 0o600 });
  return name;
}
export async function readDashboardHtml(analysisId, name) {
  if (!uuid.test(analysisId) || !/^dashboard-[a-f0-9]{16}\.html$/.test(name)) return null;
  try { return await readFile(path.join(exportsDir(analysisId), name), 'utf8'); } catch { return null; }
}

// RFC 4180 CSV with a BOM so Excel opens Korean text correctly.
function csvFile(result, { guard = true } = {}) {
  if (!result) return null;
  // Spreadsheet formula guard: text starting with = + - @ tab or CR gets a leading
  // apostrophe unless it is exactly a number (e.g. -12.5).
  const cell = v => { if (v === null || v === undefined) return ''; const t = typeof v === 'object' ? JSON.stringify(v) : String(v);
    const risky = guard && /^[=+\-@\t\r]/.test(t) && !/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t);
    return risky || /[",\r\n]/.test(t) ? '"' + (risky ? "'" : '') + t.replaceAll('"', '""') + '"' : t; };
  return '\ufeff' + [result.columns, ...result.rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
