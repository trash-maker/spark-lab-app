import { buildPlan } from '@spark-lab/pipeline';
import { describe, expect, it } from 'vitest';
import { checkScript, loadGrammar } from '@spark-lab/spark-dialect/grammar';
import { csvForEngine } from './csv-source';
import { openCobolSource } from './cobol-source';
import { describeLayout } from './copybook-view';
import { outputCsv, sourceContent } from './download';
import { EXAMPLES, EXAMPLE_SQL } from './example';
import { mergeIssues } from './issues';
import { layoutGraph } from './layout';
import { describeRecord, editField, editRecord, listRecords } from './record-view';
import { checkSources, readCsvFile, readerOf, readSourceFile, sourceStatement, type SourceFile, type SourceFiles } from './source-files';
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
  it.each(Object.values(EXAMPLES))('$label si può eseguire con entrambe le versioni', ({ sql, files }) => {
    for (const version of ['3.5.3', '4.3.0'] as const) {
      const plan = buildPlan(sql, version);
      expect([...plan.issues, ...checkSources(plan, files)]).toEqual([]);
    }
  });

  it('segnala file, formati e opzioni che non può leggere', () => {
    const plan = buildPlan("CREATE VIEW a USING csv OPTIONS (path 'x.csv', mode 'FAILFAST'); CREATE VIEW b USING parquet OPTIONS (path 'b')", '3.5.3');
    expect(checkSources(plan, {})).toHaveLength(3);
  });

  it("genera un'istruzione che lo script sa rileggere", () => {
    const file = readCsvFile("dell'anno 2026.csv", 'a\tb\n1\t2\n');
    const plan = buildPlan(sourceStatement(file)!, '3.5.3');
    expect(plan.issues).toEqual([]);
    expect(checkSources(plan, { [file.name]: file })).toEqual([]);
    expect(plan.nodes[0]).toMatchObject({ statement: { options: { sep: '\t' } } });
  });
});

describe('file EBCDIC', () => {
  const { sql, files } = EXAMPLES.ebcdic;
  const open = (changed: SourceFiles = files) => {
    const source = openCobolSource(readerOf(buildPlan(sql, '3.5.3'), 'conti.ebc')!.options, changed);
    if (!source.ok) throw new Error(source.problem);
    return source;
  };
  const withBytes = (bytes: Uint8Array) => open({ ...files, 'conti.ebc': { kind: 'ebcdic', name: 'conti.ebc', bytes } });

  it('si riconosce il tipo di file', () => {
    const kind = (name: string, text: string) => readSourceFile(name, new TextEncoder().encode(text)).kind;
    expect(kind('A.CPY', '')).toBe('copybook');
    expect(kind('a.txt', '       01  R.\n           05  A PIC X.\n')).toBe('copybook');
    expect(kind('a.txt', 'a;b\n')).toBe('csv');
    expect(kind('movimenti', 'a;b\n')).toBe('ebcdic');
  });

  it('caricandolo si propone la lettura giusta', () => {
    const file = files['conti.ebc']!;
    const statement = sourceStatement(file, files)!;
    expect(statement).toContain("copybook 'conti.cpy'");
    expect(statement).toContain("record_format 'V'");
    const plan = buildPlan(statement, '3.5.3');
    expect([...plan.issues, ...checkSources(plan, files)]).toEqual([]);
    expect(sourceStatement(file)).toContain("copybook 'conti.cpy'");
  });

  it('si spiega cosa manca', () => {
    const problems = (query: string, changed: Record<string, SourceFile> = files) => checkSources(buildPlan(query, '3.5.3'), changed).map((issue) => issue.message);
    expect(problems(sql, {})).toEqual(['conti: carica il file conti.ebc.']);
    expect(problems(sql, { 'conti.ebc': files['conti.ebc']! })).toEqual(['conti: carica il copybook conti.cpy.']);
    expect(problems(sql.replace('variable_size_occurs', 'enable_indexes'))[0]).toContain('enable_indexes non è ancora supportata');
    const copybook: SourceFile = { kind: 'copybook', name: 'conti.cpy', text: '       01  R.\n           05  A PIC X.\n           05  A PIC X.\n' };
    expect(problems("CREATE VIEW a USING cobol OPTIONS (path 'conti.ebc', copybook 'conti.cpy')", { ...files, 'conti.cpy': copybook })[0]).toContain('due campi A');
  });

  it('si elencano record e campi', () => {
    expect(listRecords(open(), 2)).toMatchObject({ ok: true, count: 5, records: [{ size: 71 }, { size: 71 }] });
    const fields = describeRecord(open(), 1);
    expect(fields.find((f) => f.name === 'SETTORE')).toMatchObject({ path: 'DATI_AZIENDA', value: 'MECC' });
    expect(fields.find((f) => f.name === 'NUM_MOVIMENTI')?.locked).toContain('numero di elementi');
  });

  it('si modificano i valori dentro al file', () => {
    const source = open();
    const field = describeRecord(source, 0).findIndex((f) => f.name === 'SALDO');
    const edited = editField(source, 0, field, '-12.34');
    if (!edited.ok) throw new Error(edited.problem);
    expect(edited.bytes).toHaveLength(source.file.bytes.length);
    expect(describeRecord(withBytes(edited.bytes), 0)[field]).toMatchObject({ value: '-12.34', hex: '00000001234D' });
    expect(editField(source, 0, field, 'x')).toMatchObject({ ok: false });
  });

  it('si aggiungono e tolgono record', () => {
    const more = withBytes(editRecord(open(), 1, 'duplicate'));
    expect(listRecords(more, 10)).toMatchObject({ count: 6 });
    expect(editRecord(more, 1, 'remove')).toEqual(open().file.bytes);
  });

  it('il tracciato mostra posizioni e lunghezze', () => {
    const copybook = files['conti.cpy'];
    const layout = describeLayout(copybook?.kind === 'copybook' ? copybook.text : '');
    expect(layout).toMatchObject({ ok: true, size: 39 + 20 * 16 });
    expect(layout.ok && layout.rows.find((row) => row.name === 'DATI_AZIENDA')).toMatchObject({ position: 24, size: 8, depth: 1 });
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
  expect(toSparkType('STRUCT(A VARCHAR, "B, C" DECIMAL(9,2), D STRUCT(E INTEGER, F BLOB)[])[]')).toBe(
    'array<struct<A:string,B, C:decimal(9,2),D:array<struct<E:int,F:binary>>>>',
  );
});

describe('mergeIssues', async () => {
  const checks = { '3.5.3': await loadGrammar('3.5.3'), '4.3.0': await loadGrammar('4.3.0') };
  const issues = (sql: string, version: '3.5.3' | '4.3.0') =>
    mergeIssues(buildPlan(sql, version).issues, { sql, version, errors: checkScript(sql, checks[version]) });

  it.each(Object.values(EXAMPLES))('$label non ha problemi', ({ sql }) => {
    expect([...issues(sql, '3.5.3'), ...issues(sql, '4.3.0')]).toEqual([]);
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

describe('download', () => {
  it('ogni sorgente si riscrive nel suo formato', () => {
    const bytes = Uint8Array.of(0, 0xc1, 0xff);
    expect(sourceContent(readSourceFile('a.ebc', bytes))).toEqual(bytes);
    expect(sourceContent(readCsvFile('a.csv', 'id;nome\r\n1;"a;b"\r\n'))).toBe('id;nome\n1;"a;b"\n');
  });

  it("nell'output null e stringa vuota restano distinti", () => {
    expect(outputCsv(['a', 'b,c'], [['x "y"', null], ['', '1\n2']])).toBe('a,"b,c"\n"x ""y""",\n"","1\n2"\n');
  });
});
