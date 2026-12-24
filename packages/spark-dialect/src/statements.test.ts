import { describe, expect, it } from 'vitest';
import { parseScript, type Statement } from './index';

const reads = (sql: string) => {
  const [statement] = parseScript(sql);
  return statement?.kind === 'query' ? statement.reads : null;
};

describe('parseScript', () => {
  it('riconosce sorgenti, viste e query', () => {
    const script = `-- letture; con un punto e virgola
CREATE OR REPLACE TEMP VIEW clienti USING csv OPTIONS (path 'cli;enti.csv', header true, 'SEP' = ';');

CREATE TEMPORARY VIEW \`attivi\` AS
SELECT * FROM clienti /* ; */ WHERE stato = 'a;b';
SELECT * FROM attivi`;
    expect(parseScript(script)).toMatchObject([
      { kind: 'source', line: 2, name: 'clienti', format: 'csv', options: { path: 'cli;enti.csv', header: 'true', sep: ';' } },
      { kind: 'query', line: 4, name: 'attivi', reads: ['clienti'], query: "SELECT * FROM clienti /* ; */ WHERE stato = 'a;b'" },
      { kind: 'query', line: 6, name: null, reads: ['attivi'] },
    ] satisfies Partial<Statement>[]);
  });

  it('segnala ciò che non è supportato', () => {
    expect(parseScript('CACHE TABLE x; CREATE TABLE y AS SELECT 1; CREATE VIEW z').map((s) => s.kind)).toEqual(Array(3).fill('unsupported'));
    expect(parseScript("CREATE VIEW a USING csv OPTIONS (path 'x' header true)")[0]?.kind).toBe('unsupported');
  });

  it('non inventa istruzioni da script vuoti', () => {
    expect(parseScript(' ;; -- solo commenti\n')).toEqual([]);
  });
});

describe('tabelle lette', () => {
  it('trova FROM, JOIN, elenchi e sottoquery', () => {
    expect(reads('SELECT a, b FROM Uno u, due JOIN tre ON u.a = tre.a WHERE a IN (SELECT x FROM quattro)')).toEqual(['uno', 'due', 'tre', 'quattro']);
    expect(reads('FROM uno |> WHERE a > 1 |> SELECT a, due')).toEqual(['uno']);
  });

  it('esclude CTE, funzioni e colonne', () => {
    expect(reads('WITH c AS (SELECT * FROM uno), d AS (SELECT * FROM c) SELECT extract(year FROM data), due FROM c, d')).toEqual(['uno']);
    expect(reads('SELECT x FROM uno LATERAL VIEW explode(a) t AS x, y')).toEqual(['uno']);
    expect(reads('SELECT * FROM range(3)')).toEqual([]);
  });
});
