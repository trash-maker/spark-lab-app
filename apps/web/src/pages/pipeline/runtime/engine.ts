import { AsyncDuckDB, VoidLogger, type AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import wasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import type { NodeOutput, PipelineNode } from '@spark-lab/pipeline';
import { COMPAT_MACROS, ENGINE_SETTINGS } from '@spark-lab/spark-dialect';
import { csvForEngine, csvReadSql } from '../lib/csv-source';
import type { SourceFiles } from '../lib/source-files';
import { fileNameOf } from '../lib/source-files';
import { toSparkType } from '../lib/spark-types';
import { createTranslator } from './translator';

/** Righe mostrate per ogni output: il conteggio resta quello reale. */
export const PREVIEW_ROWS = 200;

export interface Engine {
  /** Elimina i risultati delle esecuzioni precedenti. */
  clear: () => Promise<void>;
  execute: (node: PipelineNode, context: { ansi: boolean; files: SourceFiles }) => Promise<NodeOutput>;
}

const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

async function connect(): Promise<{ db: AsyncDuckDB; connection: AsyncDuckDBConnection }> {
  const worker = new Worker(workerUrl);
  try {
    const db = new AsyncDuckDB(new VoidLogger(), worker);
    await db.instantiate(wasmUrl);
    const connection = await db.connect();
    for (const sql of [...ENGINE_SETTINGS, ...COMPAT_MACROS]) await connection.query(sql);
    return { db, connection };
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

/** DuckDB esegue, sqlglot traduce. Ogni nodo diventa una tabella, letta da quelli successivi. */
export async function createEngine(): Promise<Engine> {
  const [{ db, connection }, translator] = await Promise.all([connect(), createTranslator()]);

  const rows = async (sql: string): Promise<(string | null)[][]> => {
    const table = await connection.query(sql);
    return table.toArray().map((row: Iterable<[string, string | null]>) => [...row].map(([, value]) => value));
  };

  const readSource = async (node: PipelineNode & { kind: 'source' }, files: SourceFiles) => {
    const { format, options } = node.statement;
    if (format !== 'csv') throw new Error(`Il formato ${format} non è ancora supportato.`);
    const file = files[fileNameOf(options.path ?? '')];
    if (!file) throw new Error(`File non caricato: ${options.path ?? '(manca path)'}`);
    const registered = `${node.id}.csv`;
    await db.dropFile(registered);
    await db.registerFileText(registered, csvForEngine(file, options));
    return csvReadSql(registered, options);
  };

  return {
    clear: async () => {
      const tables = await rows('SELECT table_name FROM duckdb_tables()');
      for (const [name] of tables) if (name) await connection.query(`DROP TABLE IF EXISTS ${quoteName(name)}`);
    },

    execute: async (node, { ansi, files }) => {
      const sql = node.kind === 'source' ? await readSource(node, files) : await translator.translate(node.statement.query, ansi);
      const table = quoteName(node.id);
      await connection.query(`CREATE OR REPLACE TABLE ${table} AS ${sql}`);
      const columns = await rows(`SELECT column_name, column_type FROM (DESCRIBE ${table})`);
      const [count] = await rows(`SELECT CAST(count(*) AS VARCHAR) FROM ${table}`);
      return {
        columns: columns.map(([name, type]) => ({ name: name ?? '', type: toSparkType(type ?? '') })),
        rows: await rows(`SELECT CAST(COLUMNS(*) AS VARCHAR) FROM ${table} LIMIT ${PREVIEW_ROWS}`),
        rowCount: Number(count?.[0] ?? 0),
        executedSql: sql,
      };
    },
  };
}
