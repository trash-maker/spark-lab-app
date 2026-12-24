import { AsyncDuckDB, VoidLogger, type AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import wasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import type { NodeOutput, PipelineNode } from '@spark-lab/pipeline';
import { COMPAT_MACROS, ENGINE_SETTINGS, type QueryStatement } from '@spark-lab/spark-dialect';
import { COBOL_FORMATS, openCobolSource } from '../lib/cobol-source';
import { csvForEngine, csvReadSql } from '../lib/csv-source';
import type { SourceFiles } from '../lib/source-files';
import { fileNameOf } from '../lib/source-files';
import { asCsv, asParquet, asTextTable, type Table } from '../lib/file-source';
import { tableForEngine, tableReadSql } from '../lib/table-source';
import { toSparkText, toSparkType } from '../lib/spark-types';
import { createTranslator } from './translator';

/** Righe mostrate per ogni output: il conteggio resta quello reale. */
export const PREVIEW_ROWS = 200;

export interface Engine {
  /** Elimina i risultati delle esecuzioni precedenti. */
  clear: () => Promise<void>;
  execute: (node: PipelineNode, context: { ansi: boolean; files: SourceFiles }) => Promise<NodeOutput>;
  /** Tutte le righe di un nodo già eseguito. */
  readAll: (node: PipelineNode) => Promise<{ columns: string[]; rows: (string | null)[][] }>;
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

  const describe = async (table: string) =>
    (await rows(`SELECT column_name, column_type FROM (DESCRIBE ${table})`)).map(([name, type]) => ({ name: name ?? '', type: toSparkType(type ?? '') }));

  const readRows = async (table: string, columns: { type: string }[], limit?: number) => {
    const read = await rows(`SELECT CAST(COLUMNS(*) AS VARCHAR) FROM ${table}${limit === undefined ? '' : ` LIMIT ${limit}`}`);
    return read.map((row) => row.map((value, i) => (value === null ? null : toSparkText(value, columns[i]!.type))));
  };

  const readSource = async (node: PipelineNode & { kind: 'source' }, files: SourceFiles, ansi: boolean) => {
    const { format, options } = node.statement;
    const registered = `${node.id}.csv`;
    const register = async (text: string) => {
      await db.dropFile(registered);
      await db.registerFileText(registered, text);
    };
    const load = async ({ columns, rows }: Table) => {
      await register(tableForEngine(columns, rows));
      return tableReadSql(registered, columns);
    };
    if (COBOL_FORMATS.includes(format)) {
      const source = openCobolSource(options, files);
      if (!source.ok) throw new Error(source.problem);
      const { reader, file } = source;
      return load({ columns: reader.columns, rows: reader.rows(file.bytes, ansi) });
    }
    const file = files[fileNameOf(options.path ?? '')];
    if (format === 'csv') {
      const csv = asCsv(file);
      if (!csv) throw new Error(`File non caricato: ${options.path ?? '(manca path)'}`);
      await register(csvForEngine(csv, options));
      return csvReadSql(registered, options);
    }
    const table = format === 'parquet' ? asParquet(file) : format === 'text' ? asTextTable(file, options) : null;
    if (!table) throw new Error(`Non riesco a leggere ${options.path ?? '(manca path)'} come ${format}.`);
    return load(table);
  };

  const translateStep = async ({ query, queryLine }: QueryStatement, ansi: boolean) => {
    try {
      return await translator.translate(query, ansi);
    } catch (error) {
      // La sintassi è già stata controllata con la grammatica di Spark: qui il limite è del traduttore.
      const message = error instanceof Error ? error.message : String(error);
      const line = /Line (\d+), Col/.exec(message)?.[1];
      const where = line ? ` (riga ${queryLine + Number(line) - 1})` : '';
      throw new Error(`Spark accetta questa query, ma Spark Lab non sa ancora tradurla${where}.\n\n${message.replace(/ Line \d+, Col: \d+\./, '')}`);
    }
  };

  return {
    clear: async () => {
      const tables = await rows('SELECT table_name FROM duckdb_tables()');
      for (const [name] of tables) if (name) await connection.query(`DROP TABLE IF EXISTS ${quoteName(name)}`);
    },

    execute: async (node, { ansi, files }) => {
      const sql = node.kind === 'source' ? await readSource(node, files, ansi) : await translateStep(node.statement, ansi);
      const table = quoteName(node.id);
      await connection.query(`CREATE OR REPLACE TABLE ${table} AS ${sql}`);
      const columns = await describe(table);
      const [count] = await rows(`SELECT CAST(count(*) AS VARCHAR) FROM ${table}`);
      return {
        columns,
        rows: await readRows(table, columns, PREVIEW_ROWS),
        rowCount: Number(count?.[0] ?? 0),
        executedSql: sql,
      };
    },

    readAll: async (node) => {
      const table = quoteName(node.id);
      const columns = await describe(table);
      return { columns: columns.map((column) => column.name), rows: await readRows(table, columns) };
    },
  };
}
