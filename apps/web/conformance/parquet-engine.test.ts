import { readFileSync } from 'node:fs';
import type { Value } from '@spark-lab/sources';
import { readParquet } from '@spark-lab/sources/parquet';
import { describe, expect, it } from 'vitest';
import { useEngine } from './engine';

/** Gli stessi file della lettura, questa volta fino alla tabella del motore. */
const folder = new URL('../../../packages/sources/conformance/', import.meta.url);
const { parquet } = JSON.parse(readFileSync(new URL('expected-files-4.3.0.json', folder), 'utf8')) as {
  parquet: Record<string, { schema?: string; rows?: Value[][] }>;
};

describe('dal file Parquet alla tabella', () => {
  const engine = useEngine();

  it.each(Object.entries(parquet).filter(([, { rows }]) => rows))('%s', async (name, { schema, rows }) => {
    const table = await readParquet(new Uint8Array(readFileSync(new URL(`files/${name}`, folder))));
    const loaded = engine.load(table);
    expect(loaded.schema).toBe(schema!.replaceAll('timestamp_ntz', 'timestamp'));
    expect(loaded.rows).toEqual(engine.comparableRows(table.columns, rows!));
  });
});
