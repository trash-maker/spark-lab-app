import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Utf8 } from 'apache-arrow';
import { loadPyodide } from 'pyodide';
import { beforeAll, describe, expect, it } from 'vitest';
import { ANSI_BY_DEFAULT, COMPAT_MACROS, ENGINE_SETTINGS, SPARK_VERSIONS, checkSyntax, registerTextFunctions, withTextFunctions } from '../src/index';
import cases from './cases.json';
import expected3 from './expected-3.5.3.json';
import expected4 from './expected-4.3.0.json';

type Result = (string | null)[][] | { error: string };
interface Expected {
  expressions: Record<string, Result>;
  queries: Record<string, Result>;
}

const EXPECTED = { '3.5.3': expected3 as Expected, '4.3.0': expected4 as Expected };

/**
 * Differenze note con Spark. Il test fallisce anche se una smette di verificarsi:
 * così l'elenco resta vero.
 */
const KNOWN_GAPS = new Set([
  // Spark 3.5.3 non accetta il punto interrogativo tra parentesi quadre e dà null: qui si legge con entrambe le versioni.
  `3.5.3 get_json_object('{"a?":1}', "$['a?']")`,
  // Servirebbero i tipi delle colonne, che il traduttore non conosce: anche qui errore, non un risultato sbagliato.
  '3.5.3 campo di un array di struct',
  '4.3.0 campo di un array di struct',
  "3.5.3 size(from_json('{}', 'MAP<STRING,INT>'))",
  "4.3.0 size(from_json('{}', 'MAP<STRING,INT>'))",
  '3.5.3 ordine per un campo di struct star',
  '4.3.0 ordine per un campo di struct star',
]);

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let translate: (sql: string, ansi: boolean, version: string) => string;
let query: (sql: string) => (string | null)[][];

beforeAll(async () => {
  const pyodide = await loadPyodide({ indexURL: dirname(require.resolve('pyodide/package.json')) });
  pyodide.unpackArchive(new Uint8Array(readFileSync(join(here, '../vendor/sqlglot-30.41.0-py3-none-any.whl'))), 'wheel');
  pyodide.FS.writeFile('json_schema.py', readFileSync(join(here, '../python/json_schema.py')));
  pyodide.runPython(readFileSync(join(here, '../python/translate.py'), 'utf8'));
  translate = pyodide.globals.get('translate');

  const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'));
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: join(dist, 'duckdb-node-eh.worker.cjs') };
  const db = await duckdb.createDuckDB({ mvp: bundle, eh: bundle }, new duckdb.VoidLogger(), withTextFunctions(duckdb.NODE_RUNTIME));
  await db.instantiate();
  const connection = db.connect();
  registerTextFunctions(connection, new Utf8());
  query = (sql) =>
    connection
      .query(`SELECT CAST(COLUMNS(*) AS VARCHAR) FROM (${sql})`)
      .toArray()
      .map((row: Iterable<[string, string | null]>) => [...row].map(([, value]) => value));
  for (const sql of [...ENGINE_SETTINGS, ...COMPAT_MACROS]) connection.query(sql);
  connection.query(`CREATE TABLE t AS ${translate(cases.setup, false, '4.3.0')}`);
  connection.query(`CREATE TABLE n AS ${translate(cases.nested, false, '4.3.0')}`);
  connection.query('CREATE TABLE e AS SELECT [10, 20, 30] AS arr, 1 AS x');
}, 60_000);

function run(sql: string, version: (typeof SPARK_VERSIONS)[number]): Result {
  const issue = checkSyntax(sql, version)[0];
  if (issue) return { error: issue.message };
  try {
    return query(translate(sql, ANSI_BY_DEFAULT[version], version));
  } catch (error) {
    return { error: String(error) };
  }
}

/** Confronta i valori; degli errori conta che ci siano, non il testo. */
function normalize(result: Result) {
  if (!Array.isArray(result)) return 'errore';
  return result.map((row) =>
    row.map((value) => {
      if (value === null) return null;
      const text = value.replace(/ 00:00:00(\+00)?$/, '');
      return text !== '' && Number.isFinite(Number(text)) ? Number(text) : text;
    }),
  );
}

describe.each(SPARK_VERSIONS)('conformità con Spark %s', (version) => {
  const all = [
    ...cases.expressions.map((e) => [e, `SELECT ${e} AS v FROM e`, EXPECTED[version].expressions[e]!] as const),
    ...Object.entries(cases.queries).map(([name, sql]) => [name, sql, EXPECTED[version].queries[name]!] as const),
  ];
  it.each(all)('%s', (name, sql, expected) => {
    const actual = run(sql, version);
    if (KNOWN_GAPS.has(`${version} ${name}`)) expect(normalize(actual)).not.toEqual(normalize(expected));
    else expect(normalize(actual), JSON.stringify(actual)).toEqual(normalize(expected));
  });
});
