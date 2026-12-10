import { roundIsVisible } from './round-state.server.mjs';
import { deletedAnalyses } from './deleted-analyses.server.mjs';
import { DuckDBInstance } from '@duckdb/node-api';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';

function databasePath() {
  return path.resolve('.data', 'analyses.duckdb');
}

async function openDatabase(existingOnly) {
  const filename = databasePath();
  if (existingOnly) await access(filename);
  else await mkdir(path.dirname(filename), { recursive: true });
  const db = await DuckDBInstance.create(filename);
  return db.connect();
}

function rawConnection(existingOnly) {
  globalThis.reaRawConnection ??= openDatabase(existingOnly).catch(error => {
    delete globalThis.reaRawConnection;
    throw error;
  });
  return globalThis.reaRawConnection;
}

export function existingConnection() {
  return globalThis.reaAnalysisConnection ?? rawConnection(true);
}

export function connection() {
  globalThis.reaAnalysisConnection ??= rawConnection(false).then(async conn => {
    await conn.run('CREATE TABLE IF NOT EXISTS analyses (id UUID PRIMARY KEY, source_id VARCHAR NOT NULL, created_at TIMESTAMP DEFAULT current_timestamp)');
    return conn;
  }).catch(error => {
    delete globalThis.reaAnalysisConnection;
    throw error;
  });
  return globalThis.reaAnalysisConnection;
}

export async function listAnalyses() {
  // Check absence before entering the shared connection cache used by writers.
  try {
    await access(databasePath());
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  const conn = await existingConnection();
  const tables = await conn.runAndReadAll(
    "SELECT 1 FROM duckdb_tables() WHERE database_name = current_database() AND schema_name = 'main' AND table_name = 'analyses'"
  );
  if (!tables.getRowObjects().length) return [];
  const rows = await conn.runAndReadAll(
    'SELECT id::VARCHAR AS id, source_id FROM main.analyses ORDER BY created_at, id'
  );
  const deleted = deletedAnalyses();
  return rows.getRowObjects().filter(row => roundIsVisible(row.id) && !deleted.has(row.id));
}

// Every analysis including deleted ones (the home list shows deleted ones under ‘지운 분석’).
export async function listAnalysesWithDeleted() {
  try { await access(databasePath()); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const conn = await existingConnection();
  const tables = await conn.runAndReadAll("SELECT 1 FROM duckdb_tables() WHERE database_name = current_database() AND schema_name = 'main' AND table_name = 'analyses'");
  if (!tables.getRowObjects().length) return [];
  const rows = await conn.runAndReadAll('SELECT id::VARCHAR AS id, source_id FROM main.analyses ORDER BY created_at, id');
  return rows.getRowObjects().filter(row => roundIsVisible(row.id));
}
