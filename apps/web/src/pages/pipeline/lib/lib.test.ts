import { buildPlan } from '@spark-lab/pipeline';
import { describe, expect, it } from 'vitest';
import { csvForEngine } from './csv-source';
import { EXAMPLE_FILES, EXAMPLE_SQL } from './example';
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
