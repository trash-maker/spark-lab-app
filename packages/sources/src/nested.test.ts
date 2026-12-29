import { describe, expect, it } from 'vitest';
import type { Value } from './columns';
import { nestedText, parseNested } from './nested';
import { parseType } from './schema-text';

const type = (text: string) => {
  const parsed = parseType(text);
  if (!parsed.ok) throw new Error(parsed.problem);
  return parsed.type;
};

describe('valori annidati in JSON', () => {
  it.each<[string, Value, string]>([
    ['array<string>', ['a "b"', null, 'true 12'], '["a \\"b\\"", null, "true 12"]'],
    ['array<bigint>', ['9007199254740993', '-1'], '[9007199254740993, -1]'],
    ['array<double>', ['1.5e+30', 'NaN'], '[1.5e+30, "NaN"]'],
    ['struct<d: decimal(20,2), b: boolean>', ['123456789012345678.90', 'true'], '{"d": 123456789012345678.90, "b": true}'],
    ['map<int,array<date>>', [['1', ['2026-12-31']]], '{"1": ["2026-12-31"]}'],
    ['map<struct<a: int>,int>', [[['1'], '2']], '[[{"a": 1}, 2]]'],
  ])('%s va e torna', (name, value, text) => {
    expect(nestedText(value, type(name))).toBe(text);
    expect(parseNested(type(name), text)).toEqual({ ok: true, value });
  });

  it('i campi mancanti sono null, quelli sconosciuti un errore', () => {
    expect(parseNested(type('struct<a: int, b: int>'), '{"b": 2}')).toEqual({ ok: true, value: [null, '2'] });
    expect(parseNested(type('struct<a: int>'), '{"x": 2}')).toEqual({ ok: false, problem: "il campo x non c'è" });
  });

  it('spiega cosa non va', () => {
    const problem = (name: string, text: string) => {
      const result = parseNested(type(name), text);
      return result.ok ? null : result.problem;
    };
    expect(problem('array<int>', '1, 2')).toContain('["a", "b"]');
    expect(problem('array<int>', '{"a": 1}')).toContain('quadre');
    expect(problem('array<int>', '["x"]')).toContain('non è un numero intero');
    expect(problem('array<int>', '[[1]]')).toContain('non è un valore semplice');
    expect(problem('map<int,int>', '{"1": 1, "01": 2}')).toContain('due volte');
  });
});
