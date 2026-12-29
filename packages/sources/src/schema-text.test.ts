import { describe, expect, it } from 'vitest';
import { parseSchema, parseType, schemaText } from './schema-text';

const problem = (text: string) => {
  const result = parseSchema(text);
  return result.ok ? null : result.problem;
};

describe('schema come testo', () => {
  it('va e torna', () => {
    const text = 'id BIGINT,\nprezzo DECIMAL(9,2),\n`data ordine` TIMESTAMP_NTZ,\nrighe ARRAY<STRUCT<codice: STRING, note: MAP<STRING, INT>>>';
    const parsed = parseSchema(text);
    expect(parsed.ok && schemaText(parsed.columns)).toBe(text);
  });

  it('accetta gli altri modi di scrivere di Spark', () => {
    const parsed = parseSchema("a long not null comment 'x, y', b: integer, c numeric, d varchar(10), città string");
    expect(parsed.ok && schemaText(parsed.columns)).toBe('a BIGINT,\nb INT,\nc DECIMAL(10,0),\nd STRING,\n`città` STRING');
    expect(parseSchema(' \n')).toEqual({ ok: true, columns: [] });
    expect(parseType('decimal(5)')).toEqual({ ok: true, type: { kind: 'decimal', precision: 5, scale: 0 } });
  });

  it('spiega cosa non va', () => {
    expect(problem('a')).toBe('manca un tipo alla fine');
    expect(problem('a NUMERO')).toBe('«NUMERO» non è un tipo');
    expect(problem('a ARRAY<INT')).toBe('manca «>» alla fine');
    expect(problem('a INT b INT')).toBe('«b» non è al suo posto');
    expect(problem('a INT,')).toBe('manca il nome di una colonna alla fine');
    expect(problem('a DECIMAL(40,2)')).toContain('38');
    expect(problem('a DECIMAL(4,5)')).toContain('superare');
    expect(problem('a constructor')).toBe('«constructor» non è un tipo');
  });
});
