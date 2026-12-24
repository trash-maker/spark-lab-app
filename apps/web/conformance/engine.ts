import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Column, ColumnType, Value } from '@spark-lab/sources';
import { beforeAll } from 'vitest';
import type { Table } from '../src/pages/pipeline/lib/file-source';
import { toSparkText, toSparkType } from '../src/pages/pipeline/lib/spark-types';
import { tableForEngine, tableReadSql } from '../src/pages/pipeline/lib/table-source';

const require = createRequire(import.meta.url);
type Query = (sql: string) => Record<string, unknown>[];

/** DuckDB vero, fuori dal browser: carica una tabella e la rilegge. */
export function useEngine() {
  let query: Query;
  let register: (name: string, text: string) => void;
  let count = 0;

  beforeAll(async () => {
    const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'));
    const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
    const bundle = { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: join(dist, 'duckdb-node-eh.worker.cjs') };
    const db = await duckdb.createDuckDB({ mvp: bundle, eh: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
    await db.instantiate();
    const connection = db.connect();
    query = (sql) => connection.query(sql).toArray();
    register = (name, text) => db.registerFileText(name, text);
  }, 60_000);

  return {
    load: ({ columns, rows }: Table) => {
      const name = `t${count++}`;
      register(`${name}.csv`, tableForEngine(columns, rows));
      query(`CREATE TABLE ${name} AS ${tableReadSql(`${name}.csv`, columns)}`);
      const described = query(`SELECT column_name AS name, column_type AS type FROM (DESCRIBE ${name})`);
      const read = query(`SELECT ${columns.map((column) => `${asText(column)} AS "${column.name}"`).join(', ')} FROM ${name}`);
      return {
        schema: `struct<${described.map((column) => `${column.name}:${toSparkType(String(column.type))}`).join(',')}>`,
        rows: read.map((row) => columns.map(({ name: column, type }) => comparable(row[column], type))),
      };
    },
    comparableRows: (columns: Column[], rows: Value[][]) => rows.map((row) => row.map((value, i) => comparable(columns[i]!.type.kind === 'string' && value !== null ? String(value).replaceAll('\uFEFF', '<BOM>') : value, columns[i]!.type))),
  };
}

/** Come testo i byte sarebbero ambigui, e il BOM si perderebbe passando da DuckDB a JavaScript. */
function asText({ name, type }: Column): string {
  if (type.kind === 'binary') return `hex("${name}")`;
  if (type.kind === 'string') return `replace("${name}", chr(65279), '<BOM>')`;
  return `CAST(${type.kind === 'map' ? `map_entries("${name}")` : `"${name}"`} AS ${textType(type)})`;
}

/** Il tipo con ogni foglia testuale, per leggere i valori senza le conversioni di Arrow. */
function textType(type: ColumnType): string {
  if (type.kind === 'array') return `${textType(type.element)}[]`;
  if (type.kind === 'map') return `STRUCT("key" ${textType(type.key)}, "value" ${textType(type.value)})[]`;
  if (type.kind === 'struct') return `STRUCT(${type.fields.map((field) => `"${field.name}" ${textType(field.type)}`).join(', ')})`;
  return 'VARCHAR';
}

function comparable(value: unknown, type: ColumnType): unknown {
  if (value === null || value === undefined) return null;
  if (type.kind === 'array') return Array.from(value as Iterable<unknown>, (item) => comparable(item, type.element));
  if (type.kind === 'map') {
    const entry: ColumnType = { kind: 'struct', fields: [{ name: 'key', type: type.key }, { name: 'value', type: type.value }] };
    // L'ordine delle chiavi non conta: Python lo cambia.
    return Array.from(value as Iterable<unknown>, (item) => comparable(item, entry) as unknown[]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }
  if (type.kind === 'struct') {
    const items = Array.isArray(value) ? value : type.fields.map((field) => (value as Record<string, unknown>)[field.name]);
    return type.fields.map((field, i) => comparable(items[i], field.type));
  }
  const text = type.kind === 'decimal' ? toSparkText(String(value), `decimal(${type.precision},${type.scale})`) : String(value);
  if (type.kind === 'string') return text;
  // Dentro ai valori annidati DuckDB mostra come testo i byte stampabili.
  if (type.kind === 'binary')
    return /^[\dA-F]*$/i.test(text) && !text.includes('\\') && text.length % 2 === 0
      ? text.toUpperCase()
      : text.replace(/\\x(..)|(.)/gs, (_, hex: string | undefined, char: string) => hex ?? char.charCodeAt(0).toString(16)).toUpperCase();
  if (type.kind === 'float') return Math.fround(floating(text));
  if (type.kind === 'double') return floating(text);
  if (type.kind === 'date' || type.kind === 'boolean' || type.kind.startsWith('timestamp')) return text;
  return text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

const floating = (text: string) => Number(text.replace('nan', 'NaN').replace(/inf$/, 'Infinity'));
