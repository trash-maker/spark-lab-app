import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitText, typeName, type ColumnType, type Value } from '../src';
import { readParquet, writeParquet, type ParquetTable } from '../src/parquet';

interface Expected {
  parquet: Record<string, { schema?: string; rows?: Value[][]; error?: string }>;
  text: { name: string; text: string; options: { wholetext?: string; lineSep?: string }; rows: [string][] }[];
}

const url = (name: string) => new URL(`./${name}`, import.meta.url);
const EXPECTED = (['3.5.3', '4.3.0'] as const).map((version) => {
  const file = url(`expected-files-${version}.json`);
  return [version, existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Expected) : { parquet: {}, text: [] }] as const;
});
const load = (name: string) => new Uint8Array(readFileSync(url(`files/${name}`)));

/** Python scrive i numeri a virgola mobile in un altro modo: conta il valore. */
function normalize(value: Value, type: ColumnType): unknown {
  if (value === null) return null;
  if (type.kind === 'float') return Math.fround(Number(floating(value)));
  if (type.kind === 'double') return Number(floating(value));
  if (!Array.isArray(value)) return value;
  if (type.kind === 'array') return value.map((item) => normalize(item, type.element));
  // L'ordine delle chiavi non conta: Python lo cambia.
  if (type.kind === 'map') return value.map((entry) => [normalize(entry![0] as Value, type.key), normalize(entry![1] as Value, type.value)]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  return type.kind === 'struct' ? value.map((item, i) => normalize(item, type.fields[i]!.type)) : value;
}
const floating = (value: Value) => String(value).replace('nan', 'NaN').replace(/inf$/, 'Infinity');

const comparable = ({ columns, rows }: ParquetTable) => normalize(rows, { kind: 'array', element: { kind: 'struct', fields: columns } });

/** Codifiche che solo Spark 4 legge: qui il file si apre con entrambe le versioni. */
const KNOWN_GAPS = new Set(['3.5.3 byte-stream-split.parquet']);

describe.each(EXPECTED)('come Spark %s', (version, expected) => {
  it.each(Object.entries(expected.parquet))('%s', async (name, { schema, rows }) => {
    if (KNOWN_GAPS.has(`${version} ${name}`)) {
      expect(rows).toBeUndefined();
      await expect(readParquet(load(name))).resolves.toBeDefined();
      return;
    }
    if (!rows) {
      await expect(readParquet(load(name))).rejects.toThrow();
      return;
    }
    const table = await readParquet(load(name));
    expect(typeName({ kind: 'struct', fields: table.columns })).toBe(schema);
    expect(comparable(table)).toEqual(comparable({ columns: table.columns, rows }));
  });

  it.each(expected.text)('testo: $name', ({ text, options, rows }) => {
    // Il BOM lo toglie già la lettura del file.
    const lines = splitText(text.replace(/^\uFEFF/, ''), { wholeText: options.wholetext === 'true', lineSeparator: options.lineSep });
    expect(lines.map((line) => [line])).toEqual(rows);
  });
});

describe('scrittura', () => {
  const readable = readdirSync(url('files/')).filter((name) => EXPECTED[0]![1].parquet[name]?.rows);

  it.each(readable)('%s, riscritto, si rilegge uguale', async (name) => {
    const table = await readParquet(load(name));
    expect(await readParquet(writeParquet(table))).toEqual(table);
  });

  it('il file che Spark ha letto è quello che scriviamo', async () => {
    const bytes = writeParquet(await readParquet(load('spark.parquet')));
    if (process.env.UPDATE_FILES) writeFileSync(url('files/spark-lab.parquet'), bytes);
    expect(bytes).toEqual(load('spark-lab.parquet'));
  });
});
