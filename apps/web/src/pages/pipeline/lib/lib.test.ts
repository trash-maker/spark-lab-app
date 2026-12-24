import { buildPlan } from '@spark-lab/pipeline';
import { describe, expect, it } from 'vitest';
import { checkScript, loadGrammar } from '@spark-lab/spark-dialect/grammar';
import { csvForEngine } from './csv-source';
import { EXAMPLE_FILES, EXAMPLE_SQL } from './example';
import { mergeIssues } from './issues';
import { layoutGraph } from './layout';
import { checkSources, readCsvFile, sourceStatement } from './source-files';
import { toSparkType } from './spark-types';

describe('csvForEngine', () => {
  const file = readCsvFile('a.csv', 'id;nome\n1;Anna;extra\n2\n');

  it('con intestazione allinea le righe alla sua larghezza', () => {
    expect(csvForEngine(file, { header: 'true', sep: ';' })).toBe('id,nome\n1,Anna\n2,\n');
  });

  it('senza intestazione usa i nomi _c0, _c1', () => {
    expect(csvForEngine(file, { sep: ';' })).toBe('_c0,_c1\nid,nome\n1,Anna\n2,\n');
  });

  it('con il separatore sbagliato legge una sola colonna, come Spark', () => {
    expect(csvForEngine(file, { header: 'true' })).toBe('id;nome\n1;Anna;extra\n2\n');
  });
});

describe('sorgenti', () => {
  it("l'esempio è eseguibile con entrambe le versioni", () => {
    for (const version of ['3.5.3', '4.3.0'] as const) {
      const plan = buildPlan(EXAMPLE_SQL, version);
      expect([...plan.issues, ...checkSources(plan, EXAMPLE_FILES)]).toEqual([]);
    }
  });

  it('segnala file, formati e opzioni che non può leggere', () => {
    const plan = buildPlan("CREATE VIEW a USING csv OPTIONS (path 'x.csv', mode 'FAILFAST'); CREATE VIEW b USING parquet OPTIONS (path 'b')", '3.5.3');
    expect(checkSources(plan, {})).toHaveLength(3);
  });

  it("genera un'istruzione che lo script sa rileggere", () => {
    const file = readCsvFile("dell'anno 2026.csv", 'a\tb\n1\t2\n');
    const plan = buildPlan(sourceStatement(file), '3.5.3');
    expect(plan.issues).toEqual([]);
    expect(checkSources(plan, { [file.name]: file })).toEqual([]);
    expect(plan.nodes[0]).toMatchObject({ statement: { options: { sep: '\t' } } });
  });
});

describe('layoutGraph', () => {
  it('mette ogni nodo sotto quelli da cui legge', () => {
    const layout = layoutGraph(buildPlan(EXAMPLE_SQL, '3.5.3').nodes);
    const y = Object.fromEntries(layout.nodes.map((n) => [n.node.id, n.y]));
    for (const { from, to } of layout.edges) expect(y[from]).toBeLessThan(y[to]!);
    expect(layout.edges).toHaveLength(5);
  });
});

it('converte i tipi DuckDB in tipi Spark', () => {
  expect(['VARCHAR', 'DECIMAL(9,2)', 'INTEGER[]', 'HUGEINT'].map(toSparkType)).toEqual(['string', 'decimal(9,2)', 'array<int>', 'bigint']);
});

describe('mergeIssues', async () => {
  const checks = { '3.5.3': await loadGrammar('3.5.3'), '4.3.0': await loadGrammar('4.3.0') };
  const issues = (sql: string, version: '3.5.3' | '4.3.0') =>
    mergeIssues(buildPlan(sql, version).issues, { sql, version, errors: checkScript(sql, checks[version]) });

  it("l'esempio non ha problemi", () => {
    expect([...issues(EXAMPLE_SQL, '3.5.3'), ...issues(EXAMPLE_SQL, '4.3.0')]).toEqual([]);
  });

  it('indica la posizione nello script, non nella query', () => {
    const sql = 'SELECT 1;\n\nCREATE TEMP VIEW a AS\nSELECT 1 AS x,, 2 AS y;\nSELECT 2 AS z FORM a';
    expect(issues(sql, '3.5.3').map(({ line, start, end }) => [line, sql.slice(start, end)])).toEqual([[4, ','], [5, 'FORM']]);
  });

  it('per ogni istruzione tiene la spiegazione più utile', () => {
    expect(issues('SELEC 1', '3.5.3').map((i) => i.message)).toEqual(['Errore di sintassi: forse «SELEC» doveva essere SELECT?']);
    const qualify = 'SELECT 1 AS a QUALIFY row_number() OVER (ORDER BY 1) = 1';
    expect(issues(qualify, '3.5.3').map((i) => i.message)).toEqual(['QUALIFY non è disponibile in Spark 3.5.3. Funziona con Spark 4.3.0.']);
    expect(issues(qualify, '4.3.0')).toEqual([]);
  });
});
