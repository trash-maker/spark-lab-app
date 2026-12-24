import type { NodeOutput, PipelineNode } from '@spark-lab/pipeline';
import { quoteName, type QueryStatement, type SparkVersion } from '@spark-lab/spark-dialect';
import { COBOL_FORMATS, openCobolSource } from '../lib/cobol-source';
import { csvForEngine, csvReadSql } from '../lib/csv-source';
import type { SourceFiles } from '../lib/source-files';
import { fileNameOf } from '../lib/source-files';
import { asCsv, asParquet, asTextTable, type Table } from '../lib/file-source';
import { tableForEngine, tableReadSql } from '../lib/table-source';
import { toSparkText, toSparkType } from '../lib/spark-types';
import { openDatabase } from './database';
import { createTranslator } from './translator';

/** Righe mostrate per ogni output: il conteggio resta quello reale. */
export const PREVIEW_ROWS = 200;

interface RunContext {
  ansi: boolean;
  version: SparkVersion;
  files: SourceFiles;
}

export interface Engine {
  /** Elimina i risultati delle esecuzioni precedenti. */
  clear: () => Promise<void>;
  execute: (node: PipelineNode, context: RunContext) => Promise<NodeOutput>;
  /** Tutte le righe di un nodo già eseguito. */
  readAll: (node: PipelineNode) => Promise<{ columns: string[]; rows: (string | null)[][] }>;
}

/** DuckDB esegue, sqlglot traduce. Ogni nodo diventa una tabella, letta da quelli successivi. */
export async function createEngine(): Promise<Engine> {
  const [{ query, registerText }, translator] = await Promise.all([openDatabase(), createTranslator()]);

  const describe = async (table: string) =>
    (await query(`SELECT column_name, column_type FROM (DESCRIBE ${table})`)).map(([name, type]) => ({ name: name ?? '', type: toSparkType(type ?? '') }));

  const readRows = async (table: string, columns: { type: string }[], limit?: number) => {
    const read = await query(`SELECT CAST(COLUMNS(*) AS VARCHAR) FROM ${table}${limit === undefined ? '' : ` LIMIT ${limit}`}`);
    return read.map((row) => row.map((value, i) => (value === null ? null : toSparkText(value, columns[i]!.type))));
  };

  const readSource = async (node: PipelineNode & { kind: 'source' }, { files, ansi }: RunContext) => {
    const { format, options } = node.statement;
    const registered = `${node.id}.csv`;
    const register = (text: string) => registerText(registered, text);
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

  const translateStep = async ({ query: sparkSql, queryLine }: QueryStatement, { ansi, version }: RunContext) => {
    try {
      return await translator.translate(sparkSql, ansi, version);
    } catch (error) {
      // La sintassi è già stata controllata con la grammatica di Spark: qui il limite è del traduttore.
      const message = error instanceof Error ? error.message : String(error);
      // Un errore con il codice c'è anche in Spark, che controlla gli argomenti dopo la sintassi.
      if (/^\[[A-Z_.]+\]/.test(message)) throw new Error(message);
      const line = /Line (\d+), Col/.exec(message)?.[1];
      const where = line ? ` (riga ${queryLine + Number(line) - 1})` : '';
      throw new Error(`Spark accetta questa query, ma Spark Lab non sa ancora tradurla${where}.\n\n${message.replace(/ Line \d+, Col: \d+\./, '')}`);
    }
  };

  return {
    clear: async () => {
      const tables = await query('SELECT table_name FROM duckdb_tables()');
      for (const [name] of tables) if (name) await query(`DROP TABLE IF EXISTS ${quoteName(name)}`);
    },

    execute: async (node, context) => {
      const sql = node.kind === 'source' ? await readSource(node, context) : await translateStep(node.statement, context);
      const table = quoteName(node.id);
      await query(`CREATE OR REPLACE TABLE ${table} AS ${sql}`);
      const columns = await describe(table);
      const [count] = await query(`SELECT CAST(count(*) AS VARCHAR) FROM ${table}`);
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
