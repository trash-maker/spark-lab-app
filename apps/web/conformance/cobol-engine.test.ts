import { readFileSync } from 'node:fs';
import type { Value } from '@spark-lab/sources';
import { describe, expect, it } from 'vitest';
import { openCobolSource } from '../src/pages/pipeline/lib/cobol-source';
import { useEngine } from './engine';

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

describe('dal file EBCDIC alla tabella', () => {
  const engine = useEngine();

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const source = openCobolSource(
      { ...c.options, path: 'dati', copybook: 'dati.cpy' },
      {
        dati: { kind: 'ebcdic', name: 'dati', bytes: Uint8Array.from(c.data.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16)) },
        'dati.cpy': { kind: 'copybook', name: 'dati.cpy', text: c.copybook },
      },
    );
    if (!source.ok) throw new Error(source.problem);
    const { columns } = source.reader;
    const loaded = engine.load({ columns, rows: source.reader.rows(source.file.bytes) });
    expect(loaded.schema).toBe(c.schema);
    expect(loaded.rows).toEqual(engine.comparableRows(columns, c.rows!));
  });
});
