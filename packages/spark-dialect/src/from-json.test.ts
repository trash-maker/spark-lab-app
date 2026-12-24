import { describe, expect, it } from 'vitest';
import type { ColumnType } from '@spark-lab/sources';
import { fromJson, fromJsonText, type JsonSchema } from './from-json';

const struct = (fields: Record<string, ColumnType>): ColumnType => ({ kind: 'struct', fields: Object.entries(fields).map(([name, type]) => ({ name, type })) });
const INT = { kind: 'int' } as const;
const STRING = { kind: 'string' } as const;
const read = (json: string, type: ColumnType, options: Partial<JsonSchema> = {}) =>
  fromJson(json, { type, failFast: false, corruptColumn: '_corrupt_record', legacyDateErrors: false, ...options });

describe('fromJson', () => {
  it('tiene i campi buoni quando altri sono del tipo sbagliato', () => {
    expect(read('{"a":"x","b":"y"}', struct({ a: INT, b: STRING }))).toEqual([null, 'y']);
  });

  it('dà una struct vuota se il JSON è rovinato e null se manca', () => {
    expect(read('{"a":1', struct({ a: INT }))).toEqual([null]);
    expect(read('  ', struct({ a: INT }))).toBeNull();
    expect(read('rotta', { kind: 'array', element: INT })).toBeNull();
  });

  it('mette la riga rovinata nel campo richiesto', () => {
    const type = struct({ _corrupt_record: STRING, a: INT });
    expect(read('{"a":"x"}', type)).toEqual(['{"a":"x"}', null]);
    expect(read('{"a":1}', type)).toEqual([null, '1']);
  });

  it('con FAILFAST si ferma', () => {
    expect(() => read('{"a":"x"}', struct({ a: INT }), { failFast: true })).toThrow('MALFORMED_RECORD');
  });

  it('si ferma sulle date che Spark 2 avrebbe corretto solo se richiesto', () => {
    const type = struct({ a: { kind: 'date' } });
    expect(read('{"a":"2026-02-30"}', type)).toEqual([null]);
    expect(() => read('{"a":"2026-02-30"}', type, { legacyDateErrors: true })).toThrow('non è una data valida');
  });

  it('riporta gli orari a UTC, ora legale compresa', () => {
    const at = (text: string) => read(`{"a":"${text}"}`, struct({ a: { kind: 'timestamp' } }));
    expect(at('2026-07-24 10:00:00 Europe/Rome')).toEqual(['2026-07-24 08:00:00']);
    expect(at('2026-12-24T10:00:00.120+01:00')).toEqual(['2026-12-24 09:00:00.12']);
    expect(at('2026-12-24 10:00:00 Europe/Atlantide')).toEqual([null]);
  });

  it('scrive i valori nella forma che DuckDB converte', () => {
    const type: ColumnType = { kind: 'array', element: struct({ a: STRING }) };
    const schema = JSON.stringify({ type, failFast: false, corruptColumn: '', legacyDateErrors: false });
    expect(fromJsonText('[{"a":"è \\"x\\""},{}]', schema)).toBe('[{"a": "è \\"x\\""}, {"a": NULL}]');
    expect(fromJsonText('[{"a":"}"}]', schema)).toBe('["{\\"a\\": \\"}\\"}"]');
  });

  it('legge date e orari nel formato indicato', () => {
    const type = struct({ a: { kind: 'date' }, b: { kind: 'timestamp' } });
    const options = { dateFormat: 'dd/MM/yyyy', timestampFormat: "dd/MM/yyyy 'alle' HH:mm" };
    expect(read('{"a":"24/12/2026","b":"24/12/2026 alle 10:11"}', type, options)).toEqual(['2026-12-24', '2026-12-24 10:11:00']);
    expect(read('{"a":"2026-12-24","b":"31/11/2026 alle 10:11"}', type, options)).toEqual([null, null]);
  });

  it('segnala i formati che Spark 3 non accetta più', () => {
    expect(() => read('{"a":"2026"}', struct({ a: { kind: 'date' } }), { dateFormat: 'YYYY' })).toThrow('usa yyyy');
  });
});
