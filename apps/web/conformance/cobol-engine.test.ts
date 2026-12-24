import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { ColumnType, Value } from '@spark-lab/sources';
import { beforeAll, describe, expect, it } from 'vitest';
import { cobolForEngine, cobolReadSql, openCobolSource } from '../src/pages/pipeline/lib/cobol-source';
import { toSparkText, toSparkType } from '../src/pages/pipeline/lib/spark-types';

interface Case {
  name: string;
  copybook: string;
  options: Record<string, string>;
  data: string;
  schema?: string;
  rows?: Value[][];
}

/** Gli stessi casi della lettura, questa volta fino alla tabella del motore. */
const path = new URL('../../../packages/sources/conformance/expected.json', import.meta.url);
const cases = (JSON.parse(readFileSync(path, 'utf8')) as Case[]).filter((c) => c.rows);

const require = createRequire(import.meta.url);
let query: (sql: string) => Record<string, unknown>[];
let register: (name: string, text: string) => void;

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

/** Il tipo con ogni foglia testuale, per leggere i valori senza le conversioni di Arrow. */
function textType(type: ColumnType): string {
  if (type.kind === 'array') return `${textType(type.element)}[]`;
  if (type.kind === 'struct') return `STRUCT(${type.fields.map((field) => `"${field.name}" ${textType(field.type)}`).join(', ')})`;
  return 'VARCHAR';
}

function comparable(value: unknown, type: ColumnType): unknown {
  if (value === null || value === undefined) return null;
  if (type.kind === 'array') return Array.from(value as Iterable<unknown>, (item) => comparable(item, type.element));
  if (type.kind === 'struct') {
    const items = Array.isArray(value) ? value : type.fields.map((field) => (value as Record<string, unknown>)[field.name]);
    return type.fields.map((field, i) => comparable(items[i], field.type));
  }
  const text = type.kind === 'decimal' ? toSparkText(String(value), `decimal(${type.precision},${type.scale})`) : String(value);
  if (type.kind === 'string') return text;
  // DuckDB mostra come testo i byte stampabili.
  if (type.kind === 'binary')
    return /^[\dA-F]*$/i.test(text) && !text.includes('\\') && text.length % 2 === 0
      ? text.toUpperCase()
      : text.replace(/\\x(..)|(.)/gs, (_, hex: string | undefined, char: string) => hex ?? char.charCodeAt(0).toString(16)).toUpperCase();
  if (type.kind === 'float') return Math.fround(Number(text));
  return type.kind === 'double' ? Number(text) : text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

describe('dal file EBCDIC alla tabella', () => {
  it.each(cases.map((c, i) => [c.name, c, i] as const))('%s', (_, c, i) => {
    const source = openCobolSource(
      { ...c.options, path: 'dati', copybook: 'dati.cpy' },
      {
        dati: { kind: 'ebcdic', name: 'dati', bytes: Uint8Array.from(c.data.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16)) },
        'dati.cpy': { kind: 'copybook', name: 'dati.cpy', text: c.copybook },
      },
    );
    if (!source.ok) throw new Error(source.problem);
    register(`${i}.csv`, cobolForEngine(source, false));
    query(`CREATE TABLE t${i} AS ${cobolReadSql(`${i}.csv`, source)}`);

    const described = query(`SELECT column_name AS name, column_type AS type FROM (DESCRIBE t${i})`);
    expect(`struct<${described.map(({ name, type }) => `${name}:${toSparkType(String(type))}`).join(',')}>`).toBe(c.schema);

    const { columns } = source.reader;
    const rows = query(`SELECT ${columns.map(({ name, type }) => `CAST("${name}" AS ${textType(type)}) AS "${name}"`).join(', ')} FROM t${i}`);
    const read = rows.map((row) => columns.map(({ name, type }) => comparable(row[name], type)));
    expect(read).toEqual(c.rows!.map((row) => row.map((value, k) => comparable(value, columns[k]!.type))));
  });
});
