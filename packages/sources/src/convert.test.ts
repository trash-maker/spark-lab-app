import { describe, expect, it } from 'vitest';
import type { ColumnType, Value } from './columns';
import { convertValue } from './convert';
import { parseType } from './schema-text';

const type = (text: string): ColumnType => {
  const parsed = parseType(text);
  if (!parsed.ok) throw new Error(parsed.problem);
  return parsed.type;
};
const convert = (value: Value, from: string, to: string) => {
  const losses = { lost: 0, rounded: 0 };
  const result = convertValue(value, type(from), type(to), losses);
  return [result, losses.lost, losses.rounded];
};

describe('cambio di tipo', () => {
  it('converte i valori che ci stanno', () => {
    expect(convert('12', 'int', 'bigint')).toEqual(['12', 0, 0]);
    expect(convert('3.00', 'decimal(9,2)', 'int')).toEqual(['3', 0, 0]);
    expect(convert('3', 'int', 'decimal(9,2)')).toEqual(['3.00', 0, 0]);
    expect(convert(' 7 ', 'string', 'int')).toEqual(['7', 0, 0]);
    expect(convert('true', 'boolean', 'int')).toEqual(['1', 0, 0]);
    expect(convert('0', 'bigint', 'boolean')).toEqual(['false', 0, 0]);
    expect(convert('2026-12-31', 'date', 'timestamp')).toEqual(['2026-12-31 00:00:00', 0, 0]);
    expect(convert('è', 'string', 'binary')).toEqual(['C3A8', 0, 0]);
    expect(convert('C3A8', 'binary', 'string')).toEqual(['è', 0, 0]);
    expect(convert('0.1', 'float', 'double')).toEqual(['0.10000000149011612', 0, 0]);
    expect(convert(null, 'int', 'date')).toEqual([null, 0, 0]);
  });

  it('conta quelli che si perdono', () => {
    expect(convert('3.50', 'decimal(9,2)', 'int')).toEqual([null, 1, 0]);
    expect(convert('300', 'int', 'tinyint')).toEqual([null, 1, 0]);
    expect(convert('ciao', 'string', 'date')).toEqual([null, 1, 0]);
    expect(convert('FF', 'binary', 'string')).toEqual([null, 1, 0]);
    expect(convert(['a'], 'array<string>', 'string')).toEqual([null, 1, 0]);
  });

  it('conta quelli arrotondati', () => {
    expect(convert('2026-12-31 18:30:00', 'timestamp', 'date')).toEqual(['2026-12-31', 0, 1]);
    expect(convert('9007199254740993', 'bigint', 'double')[2]).toBe(1);
    expect(convert('16777217', 'int', 'float')[2]).toBe(1);
    expect(convert('0.10', 'decimal(9,2)', 'double')).toEqual(['0.1', 0, 0]);
    expect(convert('0.1', 'double', 'float')[2]).toBe(1);
    expect(convert('0.5', 'double', 'float')[2]).toBe(0);
  });

  it('entra nei tipi annidati', () => {
    expect(convert(['1', 'x'], 'array<string>', 'array<int>')).toEqual([['1', null], 1, 0]);
    expect(convert(['1', 'a'], 'struct<n: int, s: string>', 'struct<nuovo: int, n: bigint>')).toEqual([[null, '1'], 1, 0]);
    expect(convert([['1', '2']], 'map<string,int>', 'map<int,string>')).toEqual([[['1', '2']], 0, 0]);
    expect(convert([['1', 'a'], ['01', 'b']], 'map<string,string>', 'map<int,string>')).toEqual([null, 1, 0]);
  });
});
