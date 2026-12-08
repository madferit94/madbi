'use client';

import { useEffect, useRef, useState } from 'react';
import { parse } from 'csv-parse/browser/esm/sync';
import { useRouter } from 'next/navigation';
import { openWorkbook, sheetToCsvFile } from '../lib/xlsx-read.client';
import { csvOptions, maxBytes, maxRows, maxColumns, maxCells, maxLargeBytes, maxLargeColumns } from '../lib/csv-policy';
import DataGrid from './DataGrid';
import {StartAnalysisCell,analysisDestination} from './StartAnalysisCell';
import ForecastPreparation from './ForecastPreparation';

const previewRows = 20;

export default function LocalCsvPreview() {
  const [table, setTable] = useState(null);
  const [message, setMessage] = useState('');
  const selection = useRef(0);

  const selected = useRef(null);
  const busy = useRef(false);
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState('');
  const [workbook, setWorkbook] = useState(null);   // {book, file, sheet} while an Excel file is chosen
  const fileInput = useRef(null);
  const router = useRouter();

  async function start(kind) {
    if (busy.current || !selected.current) return;
    busy.current = true;
    setStarting(true);
    setMessage('');
    const { file, id } = selected.current;
    try {
      const res = await fetch('/api/csv-analyses', {
        method: 'POST', body: file,
        headers: { 'x-analysis-id': id, 'x-csv-name': encodeURIComponent(file.name), ...(selected.current.large ? {'x-csv-large': '1'} : {}) },
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (result.id !== id || result.source_id !== 'csv-'+id) throw Error('저장한 CSV를 확인하지 못했습니다.');
      router.push(await analysisDestination(id,kind,selected.current.cellIds));
    } catch (error) {
      setMessage(error.message || '로컬 분석을 열 수 없습니다.');
      busy.current = false;
      setStarting(false);
    }
  }

  async function choose(event) {
    const version = ++selection.current;
    let file = event.target.files[0];
    selected.current = null;
    setTable(null);
    setMessage('');
    if (!file) return;
    // Excel workbook: read it here, let the user pick a sheet, and go on with that sheet as CSV.
    if (/\.xlsx$/i.test(file.name)) {
      setMessage('엑셀 파일을 읽는 중입니다.');
      try {
        const book = event.workbook ?? await openWorkbook(file);
        if (version !== selection.current) return;
        const sheet = event.sheet ?? book.sheets[0];
        setWorkbook({ book, file, sheet });
        file = await sheetToCsvFile(book, sheet, file.name);
        if (version !== selection.current) return;
      } catch (failure) { if (version === selection.current) { setWorkbook(null); setMessage(failure.message || '엑셀 파일을 읽을 수 없습니다.'); } return; }
    } else setWorkbook(null);
    if (/\.xls$/i.test(file.name)) { setMessage('예전 엑셀 형식(.xls)은 읽을 수 없습니다. 엑셀에서 .xlsx나 CSV로 저장해 주세요.'); return; }
    if (!/\.csv$/i.test(file.name)) {
      setMessage('CSV 또는 엑셀(.xlsx) 파일을 선택해 주세요.');
      return;
    }
    if (file.size > maxLargeBytes) {
      setMessage('200MB 이하의 CSV를 선택해 주세요.');
      return;
    }
    setMessage('파일을 읽는 중입니다.');
    let converted = '';
    try {
      // Excel's Korean CSVs are often CP949 (EUC-KR) or UTF-8 with a BOM: the
      // app stores UTF-8 without a BOM, so convert here before preview/upload.
      const head = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
      const whole = file.size > head.length ? head.lastIndexOf(10) + 1 : head.length;
      let utf8 = true;
      try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, whole)); } catch { utf8 = false; }
      // Also the end of a long file (Korean text may only appear further down).
      if (utf8 && file.size > head.length) {
        const tail = new Uint8Array(await file.slice(Math.max(head.length, file.size - 1024 * 1024)).arrayBuffer());
        const from = tail.indexOf(10) + 1;
        try { new TextDecoder('utf-8', { fatal: true }).decode(tail.subarray(from)); } catch { utf8 = false; }
      }
      const utf16 = (head[0] === 0xFF && head[1] === 0xFE) ? 'utf-16le' : (head[0] === 0xFE && head[1] === 0xFF) ? 'utf-16be' : null;
      if (utf16) {
        const text = new TextDecoder(utf16).decode(await file.arrayBuffer());
        file = new File([text.replace(/^\ufeff/, '')], file.name, { type: 'text/csv' });
        converted = 'UTF-16 파일을 UTF-8로 바꿔 읽었습니다. ';
      } else if (!utf8) {
        const text = new TextDecoder('euc-kr').decode(await file.arrayBuffer());
        file = new File([text], file.name, { type: 'text/csv' });
        converted = 'CP949(EUC-KR) 파일을 UTF-8로 바꿔 읽었습니다. ';
      } else if (head[0] === 0xEF && head[1] === 0xBB && head[2] === 0xBF) {
        file = new File([file.slice(3)], file.name, { type: 'text/csv' });
      }
      if (version !== selection.current) return;
      if (file.size > maxLargeBytes) { setMessage('200MB 이하의 CSV를 선택해 주세요.'); return; }
    } catch {
      if (version === selection.current) setMessage('파일을 읽을 수 없습니다.');
      return;
    }
    const large = file.size > maxBytes;
    try {
      // Large files: preview from the first megabyte only (cut at the last full line).
      const buffer = await (large ? file.slice(0, 1024 * 1024) : file).arrayBuffer();
      if (version !== selection.current) return;
      let text = new TextDecoder('utf-8', { fatal: !large }).decode(buffer);
      if (large) text = text.slice(0, text.lastIndexOf('\n') + 1);
      const [columns, ...rows] = parse(text, {
        ...csvOptions,
        to: previewRows + 1,
      });
      if (!columns) throw new Error();
      if (columns.length > maxLargeColumns) {
        setMessage(`열이 ${columns.length.toLocaleString('ko-KR')}개입니다. 최대 ${maxLargeColumns.toLocaleString('ko-KR')}열까지 열 수 있습니다.`);
        return;
      }
      const wide = columns.length > maxColumns;
      // Small in bytes but over the in-memory limits (rows/cells): also the original-file (DuckDB) path.
      const dataRows = large ? 0 : Math.max(0, text.split('\n').filter(line => line.trim()).length - 1);
      const manyRows = !large && (wide || dataRows > maxRows || dataRows * columns.length > maxCells);
      selected.current = { file, id: crypto.randomUUID(), cellIds:{}, large: large || manyRows };
      setTable({ name: file.name, columns, rows, large: large || manyRows ? file.size : null, manyRows: manyRows ? dataRows : 0, wide });
      setMessage(converted);
    } catch {
      if (version === selection.current) {
        setMessage('파일을 읽을 수 없습니다. 인코딩(UTF-8 또는 CP949)과 CSV 형식을 확인해 주세요.');
      }
    }
  }

  // ‘+ 데이터 추가’ in the left list opens the file picker here on the start screen.
  useEffect(() => { const open = () => fileInput.current?.click();
    window.addEventListener('madbi:add-data', open); return () => window.removeEventListener('madbi:add-data', open); }, []);
  // Drop a CSV anywhere on the start screen (instead of the web view opening the file).
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const over = e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); };
    const leave = e => { if (e.relatedTarget === null) setDragging(false); };
    const drop = e => {
      if (!hasFiles(e)) return;
      e.preventDefault(); setDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file && !starting) { setPicked(file.name); choose({ target: { files: [file] } }); }
    };
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  });

  return <section aria-label="로컬 CSV 미리보기" className="csv-preview">
    {dragging && <div className="drop-overlay" aria-hidden="true"><div>CSV 파일을 놓으면 미리보기를 엽니다</div></div>}
    <h2>로컬 CSV 미리보기</h2>
    <div className="file-pick"><span id="csv-pick-label">CSV·엑셀 파일 선택</span>
      <input ref={fileInput} type="file" className="visually-hidden" tabIndex={-1} aria-hidden="true" disabled={starting} accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={e=>{ setPicked(e.target.files[0]?.name ?? ''); choose(e); }}/>
      <button type="button" className="file-pick-button" disabled={starting} aria-describedby="csv-pick-label"
        onClick={()=>fileInput.current?.click()}>파일 고르기…</button>
      <span className="file-pick-name" aria-live="polite">{picked || '선택한 파일 없음 · 창에 끌어다 놓아도 됩니다'}</span></div>
    <p>CSV(UTF-8 · 엑셀 한글 CP949 자동 변환)나 엑셀(.xlsx) 파일의 헤더와 처음 {previewRows}개 행을 먼저 확인합니다.</p>
    {workbook && workbook.book.sheets.length > 1 && <p className="sheet-pick"><label>시트 <select value={workbook.sheet} disabled={starting}
      onChange={e=>choose({target:{files:[workbook.file]}, workbook:workbook.book, sheet:e.target.value})}>
      {workbook.book.sheets.map(name=><option key={name}>{name}</option>)}</select></label> <small>시트 {workbook.book.sheets.length}개 중 하나를 원본으로 씁니다</small></p>}
    {message && <p role="status">{message}</p>}
    {table && <>
      <p>‘이 CSV로 질문하기’를 누르면 파일 전체를 검증한 뒤 파일명·헤더·모든 데이터 행을 새 분석과 함께 이 Mac의
         이 앱의 데이터 폴더에만 저장합니다(위치는 설정에서 확인). 미리보기만 열면 저장하지 않습니다.</p>
      {table.manyRows ? <p>{table.wide ? `열이 많은 파일(${table.columns.length.toLocaleString('ko-KR')}열)` : `행이 많은 파일(약 ${table.manyRows.toLocaleString('ko-KR')}행)`}: 원본을 그대로 보관하고 자연어 분석(DuckDB)으로 전체 행을 계산합니다. 빠른 계산·워크북 셀은 {maxRows.toLocaleString('ko-KR')}행·{maxColumns}열·셀 {maxCells.toLocaleString('ko-KR')}개 이하에서만 됩니다.</p>
        : table.large ? <p>큰 파일({(table.large/1024/1024).toFixed(1)}MB): 원본을 그대로 보관하고 자연어 분석(DuckDB)으로 전체 행을 계산합니다. 최대 200MB · {maxLargeColumns.toLocaleString('ko-KR')}열. 빠른 계산·워크북 셀은 512KB 이하에서만 됩니다.</p>
        : <p>512KB · {maxRows.toLocaleString('ko-KR')}행 · {maxColumns}열 이하면 빠른 계산·워크북 셀까지 쓸 수 있습니다. 더 큰 파일(200MB까지)은 자연어 분석 전용으로 열립니다</p>}
      <button disabled={starting} onClick={()=>start()}>{starting ? '검증 및 저장 중…' : '이 CSV로 질문하기'}</button>
      <DataGrid source={table}/>
      <ForecastPreparation name={table.name} columns={table.columns} disabled={starting}/>
      {!table.large && <StartAnalysisCell onStart={start} disabled={starting}/>}
    </>}
  </section>;
}
