import { BROWSER_RUNTIME, createDuckDB, VoidLogger } from '@duckdb/duckdb-wasm/blocking';
import wasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import { COMPAT_MACROS, ENGINE_SETTINGS, registerTextFunctions, withTextFunctions } from '@spark-lab/spark-dialect';
import { Utf8 } from 'apache-arrow';
import { serve } from './worker-client';

/** Una query, oppure un file da registrare prima di leggerlo (sostituisce quello con lo stesso nome). */
export type DatabaseRequest = { sql: string } | { file: string; bytes: Uint8Array };

export type DatabaseRows = (string | null)[][];

/** Si usa DuckDB in modo sincrono, dentro a questo worker: solo così accetta funzioni scritte in JavaScript. */
async function open() {
  const bundle = { mainModule: wasmUrl, mainWorker: '' };
  const db = await createDuckDB({ mvp: bundle, eh: bundle }, new VoidLogger(), withTextFunctions(BROWSER_RUNTIME));
  await db.instantiate(() => {});
  const connection = db.connect();
  registerTextFunctions(connection, new Utf8());
  for (const sql of [...ENGINE_SETTINGS, ...COMPAT_MACROS]) connection.query(sql);
  return { db, connection };
}

const ready = open();

serve<DatabaseRequest, DatabaseRows>(async (request) => {
  const { db, connection } = await ready;
  if ('sql' in request) return connection.query(request.sql).toArray().map((row: Iterable<[string, string | null]>) => [...row].map(([, value]) => value));
  db.dropFile(request.file);
  db.registerFileBuffer(request.file, request.bytes);
  return [];
});
