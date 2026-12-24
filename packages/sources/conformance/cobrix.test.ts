import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createCobolReader, encodeValue, parseCopybook, readCobolOptions, type ColumnType, type Value } from '../src/cobol';

interface Case {
  name: string;
  copybook: string;
  options: Record<string, string>;
  data: string;
  schema?: string;
  rows?: Value[][];
  error?: string;
}

const cases = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8')) as Case[];

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

function typeName(type: ColumnType): string {
  if (type.kind === 'array') return `array<${typeName(type.element)}>`;
  if (type.kind === 'struct') return `struct<${type.fields.map((field) => `${field.name}:${typeName(field.type)}`).join(',')}>`;
  return type.kind === 'decimal' ? `decimal(${type.precision},${type.scale})` : type.kind;
}

/** Lo stesso valore scritto nello stesso modo: decimali completi e numeri in virgola mobile normalizzati. */
function normalize(value: Value, type: ColumnType): Value {
  if (value === null) return null;
  if (Array.isArray(value)) {
    if (type.kind === 'array') return value.map((item) => normalize(item, type.element));
    return type.kind === 'struct' ? value.map((item, i) => normalize(item, type.fields[i]!.type)) : value;
  }
  if (type.kind === 'float') return String(Math.fround(Number(value)));
  if (type.kind === 'double') return String(Number(value));
  if (type.kind !== 'decimal') return value;
  const [integers = '', decimals = ''] = value.split('.');
  return type.scale === 0 ? integers : `${integers}.${decimals.padEnd(type.scale, '0')}`;
}

function read({ copybook, options, data }: Case) {
  const result = readCobolOptions(options);
  if (!result.ok) throw new Error(result.problem);
  const reader = createCobolReader(parseCopybook(copybook, result.options.copybook), result.options);
  const type: ColumnType = { kind: 'struct', fields: reader.columns };
  const rows = reader.rows(fromHex(data));
  return { reader, options: result.options, type, rows };
}

describe('come Cobrix', () => {
  it.each(cases.filter((c) => c.rows).map((c) => [c.name, c] as const))('%s', (_, c) => {
    const { type, rows } = read(c);
    expect(typeName(type)).toBe(c.schema);
    expect(rows.map((row) => normalize(row, type))).toEqual(c.rows!.map((row) => normalize(row, type)));
  });

  it.each(cases.filter((c) => c.error).map((c) => [c.name, c] as const))('%s', (_, c) => {
    expect(() => read(c)).toThrow();
  });
});

/** Spazi di riempimento, zeri iniziali e segno + non fanno parte del valore, anche quando si leggono come testo. */
const comparable = (value: string | null) => value?.trimEnd().replace(/^[+]?(-?)0*(?=\d)/, '$1');

describe('scrittura', () => {
  it('ogni valore letto, riscritto nel campo, si rilegge uguale', () => {
    let checked = 0;
    for (const c of cases.filter((item) => item.rows)) {
      const { reader, options } = read(c);
      const bytes = fromHex(c.data);
      for (const { start, end } of reader.split(bytes).records) {
        const record = bytes.subarray(start, end);
        for (const { field, start: at, value } of reader.fields(record)) {
          if (value === null || at + field.size > record.length) continue;
          // Con cifre pari dopo VP Cobrix legge un decimo del numero scritto da COBOL: si scrive come COBOL.
          const { type } = field;
          if (type.kind === 'number' && type.usage === 'COMP-3' && type.scaleFactor < 0 && type.digits % 2 === 0) continue;
          const encoded = encodeValue(type, field.size, value, options);
          // Byte senza senso possono dare valori che nessun programma COBOL scriverebbe.
          if (!encoded.ok) continue;
          expect(encoded.bytes.length, `${c.name}, ${field.name}`).toBe(field.size);
          const copy = Uint8Array.from(record);
          copy.set(encoded.bytes, at);
          const again = reader.fields(copy).find((other) => other.field === field && other.start === at);
          expect(comparable(again?.value ?? null), `${c.name}, ${field.name} ${field.picture}`).toBe(comparable(value));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(7_000);
  });
});
