import { describe, expect, it } from 'vitest';
import { loadGrammar } from '../src/grammar';
import { SPARK_VERSIONS } from '../src/index';
import expected3 from './expected-3.5.3.json';
import expected4 from './expected-4.3.0.json';

type Expected = Record<string, number[] | null>;
const EXPECTED = { '3.5.3': expected3.syntax as Expected, '4.3.0': expected4.syntax as Expected };

/** Da offset a [riga, colonna] contando i caratteri Unicode, come fa Spark. */
function position(sql: string, offset: number): [number, number] {
  const lines = sql.slice(0, offset).split('\n');
  return [lines.length, Array.from(lines[lines.length - 1]!).length];
}

describe.each(SPARK_VERSIONS)('sintassi come Spark %s', async (version) => {
  const check = await loadGrammar(version);
  it.each(Object.entries(EXPECTED[version]))('%s', (sql, expected) => {
    const error = check(sql);
    expect(error && position(sql, error.reportedAt), error?.message).toEqual(expected);
  });
});
