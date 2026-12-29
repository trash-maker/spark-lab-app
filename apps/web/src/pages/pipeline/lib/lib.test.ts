import { buildPlan } from '@spark-lab/pipeline';
import { describe, expect, it } from 'vitest';
import { checkScript, loadGrammar } from '@spark-lab/spark-dialect/grammar';
import { csvForEngine } from './csv-source';
import { openCobolSource } from './cobol-source';
import { describeLayout } from './copybook-view';
import { outputCsv, sourceContent } from './download';
import { EXAMPLES, EXAMPLE_SQL } from './example';
import { asCsv, asTextTable } from './file-source';
import { mergeIssues } from './issues';
import { layoutGraph } from './layout';
import { addOptions } from '@spark-lab/spark-dialect';
import { chooseVersion, clearVersion, decideOptions, describeRecord, editField, editRecord, editRecordList, listRecords, type RecordField, type RecordSection } from './record-view';
import { checkSources, keepLineEndings, readCsvFile, readerOf, readSourceFile, sourceStatement, type ParquetFile, type SourceFile, type SourceFiles } from './source-files';
import { addRow, describeColumns, describeRows, editCell, removeRow } from './table-view';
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
    const plan = buildPlan("CREATE VIEW a USING csv OPTIONS (path 'x.csv', mode 'FAILFAST'); CREATE VIEW b USING avro OPTIONS (path 'b')", '3.5.3');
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

  it('si riconosce il tipo di file', async () => {
    const kind = async (name: string, content: string | number[]) =>
      (await readSourceFile(name, typeof content === 'string' ? new TextEncoder().encode(content) : Uint8Array.from(content))).kind;
    expect(await kind('A.CPY', '')).toBe('copybook');
    expect(await kind('a.txt', '       01  R.\n           05  A PIC X.\n')).toBe('copybook');
    expect(await kind('a.txt', 'a;b\n1;2\n')).toBe('csv');
    expect(await kind('a.txt', 'Ciao, come va?\nBene.\n')).toBe('text');
    expect(await kind('perché.txt', [0x70, 0xe9, 0x0a])).toBe('text');
    expect(await kind('app.log', 'a;b\n1;2\n')).toBe('text');
    expect(await kind('movimenti', [0xc1, 0xc2, 0x40, 0xf1])).toBe('ebcdic');
    expect(await kind('movimenti', [0x40, 0x40, 0x00, 0x0c])).toBe('ebcdic');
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

  const allFields = (sections: RecordSection[]): RecordField[] => sections.flatMap((section) => (section.kind === 'fields' ? section.fields : section.kind === 'choice' ? allFields(section.choice.sections) : []));
  const fieldsOf = (source: ReturnType<typeof open>, index: number) => allFields(describeRecord(source, index));
  const choiceOf = (source: ReturnType<typeof open>, index = 0) => describeRecord(source, index).flatMap((section) => (section.kind === 'choice' ? [section.choice] : []))[0]!;
  const reopen = (source: ReturnType<typeof open>, bytes: Uint8Array) => ({ ...source, file: { ...source.file, bytes } });

  it('le alternative stanno al loro posto nel record, con la versione che vale', () => {
    expect(describeRecord(open(), 0).map(({ kind }) => kind)).toEqual(['fields', 'choice', 'fields', 'list']);
    expect(choiceOf(open())).toMatchObject({ position: [24, 31], active: 'DATI_PERSONA', decider: { name: 'TIPO', value: 'P' }, candidates: [], versions: [{ ids: ['P'] }, { ids: ['A'] }] });
  });

  it('cambiando versione si segnalano i dati di quella di prima', () => {
    const source = open();
    const type = fieldsOf(source, 0).find((field) => field.name === 'TIPO')!.id;
    const edited = editField(source, 0, type, 'A');
    if (!edited.ok) throw new Error(edited.problem);
    expect(edited.switched).toEqual({ choice: 0, from: 'DATI_PERSONA', to: 'DATI_AZIENDA', hex: 'F1F9F8F4F0F3F1F2' });
    const cleared = clearVersion(reopen(source, edited.bytes), 0, 0, 'DATI_AZIENDA');
    if (!cleared.ok) throw new Error(cleared.problem);
    const next = reopen(source, cleared.bytes);
    expect(fieldsOf(next, 0).filter((field) => field.path === 'DATI_AZIENDA').map((field) => field.value)).toEqual(['0', '']);
    // Senza dati da perdere la nuova versione parte da zero, senza chiedere.
    const back = editField(next, 0, type, 'P');
    expect(back).toMatchObject({ ok: true, switched: null });
    if (back.ok) expect(fieldsOf(reopen(source, back.bytes), 0).find((field) => field.name === 'NATO_IL')?.value).toBe('0');
  });

  it('un valore non previsto lascia scegliere la versione', () => {
    const source = open();
    const edited = editField(source, 0, 1, 'X');
    if (!edited.ok) throw new Error(edited.problem);
    const wrong = reopen(source, edited.bytes);
    expect(edited.switched).toBeNull();
    expect(choiceOf(wrong)).toMatchObject({ active: null, decider: { value: 'X' }, sections: [], hex: 'F1F9F8F4F0F3F1F2' });
    expect(chooseVersion(wrong, 0, 0, 'DATI_PERSONA')).toMatchObject({ ok: true, switched: { from: null, to: 'DATI_PERSONA' } });
  });

  it('senza un campo che decide si leggono tutte le versioni, e le opzioni si possono aggiungere', () => {
    const plain = sql.replace(/,\s*segment_field[\s\S]*?=> A'/, '');
    const statement = readerOf(buildPlan(plain, '3.5.3'), 'conti.ebc')!;
    const source = openCobolSource(statement.options, files);
    if (!source.ok) throw new Error(source.problem);
    const choice = choiceOf(source);
    expect(choice).toMatchObject({ decider: null, active: null });
    expect(choice.candidates).toContain('TIPO');
    expect(allFields(choice.sections).map((field) => field.name)).toEqual(['NATO_IL', 'DIPENDENTI', 'SETTORE']);
    const versions = [{ name: 'DATI_PERSONA', values: 'P' }, { name: 'DATI_AZIENDA', values: 'A' }];
    const result = decideOptions(source, versions, 'TIPO');
    if (!result.ok) throw new Error(result.problem);
    const plan = buildPlan(addOptions(plain, statement, result.options), '3.5.3');
    expect([...plan.issues, ...checkSources(plan, files)]).toEqual([]);
    const decided = openCobolSource(readerOf(plan, 'conti.ebc')!.options, files);
    if (!decided.ok) throw new Error(decided.problem);
    expect(choiceOf(decided)).toMatchObject({ active: 'DATI_PERSONA' });
    expect(decideOptions(source, [versions[0]!, { name: 'DATI_AZIENDA', values: '' }], 'TIPO')).toMatchObject({ ok: false });
    // Con segment_field già scritto si aggiungono solo i valori.
    const filtered = openCobolSource({ ...statement.options, segment_field: 'TIPO' }, files);
    if (!filtered.ok) throw new Error(filtered.problem);
    expect(choiceOf(filtered).candidates).toEqual(['TIPO']);
    expect(decideOptions(filtered, versions, 'TIPO')).toEqual({ ok: true, options: { 'redefine-segment-id-map:0': 'DATI_PERSONA => P', 'redefine-segment-id-map:1': 'DATI_AZIENDA => A' } });
  });

  it('una lista del record è una tabella, che si allunga e si accorcia', () => {
    const listOf = (source: ReturnType<typeof open>) => describeRecord(source, 0).flatMap((section) => (section.kind === 'list' ? [section.list] : []))[0]!;
    const list = listOf(open());
    expect(list).toMatchObject({ name: 'MOVIMENTI', columns: ['DATA_MOV', 'CAUSALE', 'IMPORTO'], counter: 'NUM_MOVIMENTI', max: 20, canAdd: true, canRemove: true });
    expect(list.rows.map((row) => row.map((field) => field.value))).toEqual([['20261202', 'CAR', '480.50'], ['20261210', 'BON', '2300.00']]);
    const added = editRecordList(open(), 0, list.id, { kind: 'add' });
    if (!added.ok) throw new Error(added.problem);
    const longer = withBytes(added.bytes);
    expect(listRecords(longer, 5)).toMatchObject({ count: 5, records: [{ size: 87 }, { size: 71 }, { size: 55 }, { size: 87 }, { size: 39 }] });
    expect(listOf(longer).rows[2]!.map((field) => field.value)).toEqual(['0', '', '0.00']);
    expect(fieldsOf(longer, 0).find((f) => f.name === 'NUM_MOVIMENTI')).toMatchObject({ value: '3' });
    const removed = editRecordList(longer, 0, list.id, { kind: 'remove', element: 2 });
    expect(removed.ok && removed.bytes).toEqual(open().file.bytes);
  });

  it('si elencano record e campi', () => {
    expect(listRecords(open(), 2)).toMatchObject({ ok: true, count: 5, records: [{ size: 71 }, { size: 71 }] });
    const fields = fieldsOf(open(), 1);
    expect(fields.find((f) => f.name === 'SETTORE')).toMatchObject({ path: 'DATI_AZIENDA', value: 'MECC' });
    expect(fields.find((f) => f.name === 'NUM_MOVIMENTI')?.locked).toContain('Si aggiorna da solo');
  });

  it('si modificano i valori dentro al file', () => {
    const source = open();
    const field = fieldsOf(source, 0).find((f) => f.name === 'SALDO')!.id;
    const edited = editField(source, 0, field, '-12.34');
    if (!edited.ok) throw new Error(edited.problem);
    expect(edited.bytes).toHaveLength(source.file.bytes.length);
    expect(fieldsOf(withBytes(edited.bytes), 0).find((f) => f.id === field)).toMatchObject({ value: '-12.34', hex: '00000001234D' });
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
  expect(toSparkType('MAP(VARCHAR, STRUCT(A INTEGER, B MAP(INTEGER, DATE))[])')).toBe('map<string,array<struct<A:int,B:map<int,date>>>>');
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

describe('testo', () => {
  const file: SourceFile = { kind: 'text', name: 'a.log', text: 'a;b\r\n1;2\r\n' };

  it('un file si legge sia come testo sia come CSV', async () => {
    const csv = readCsvFile('a.csv', 'a;b\n1;"2"\n');
    expect(asTextTable(csv, {})?.rows).toEqual([['a;b'], ['1;"2"']]);
    expect(asTextTable({ ...csv, rows: [['a']], text: undefined }, {})?.rows).toEqual([['a']]);
    expect(asCsv(file)?.rows).toEqual([['a', 'b'], ['1', '2']]);
    const plan = buildPlan("CREATE VIEW a USING csv OPTIONS (path 'a.log', sep ';'); CREATE VIEW b USING text OPTIONS (path 'a.log', wholetext 'true')", '3.5.3');
    expect(checkSources(plan, { 'a.log': file })).toEqual([]);
  });

  it('le opzioni sbagliate sono segnalate', () => {
    const problems = (query: string) => checkSources(buildPlan(query, '3.5.3'), { 'a.log': file }).map((issue) => issue.message);
    expect(problems("CREATE VIEW a USING text OPTIONS (path 'a.log', wholetext 'sì')")).toEqual(["a: l'opzione wholetext vuole true o false."]);
    expect(problems("CREATE VIEW a USING text OPTIONS (path 'a.log', encoding 'latin1')")[0]).toContain('encoding non è ancora supportata');
    expect(problems("CREATE VIEW a USING parquet OPTIONS (path 'a.log')")).toEqual(['a: a.log non è un file Parquet.']);
  });

  it('modificandolo restano le sue interruzioni di riga', () => {
    expect(keepLineEndings('a\r\nb', 'a\nc\n')).toBe('a\r\nc\r\n');
    expect(keepLineEndings('a\nb', 'a\nc')).toBe('a\nc');
  });
});

describe('Parquet', () => {
  const file = EXAMPLES.parquet.files['vendite.parquet'] as ParquetFile;
  const column = (name: string) => file.columns.findIndex((c) => c.name === name);

  it('le celle si controllano con il tipo della colonna', () => {
    const edit = (name: string, text: string) => {
      const result = editCell(file, 0, column(name), text);
      return result.ok ? result.file.rows[0]![column(name)] : result.problem;
    };
    expect(edit('prezzo', '7.5')).toBe('7.50');
    expect(edit('prezzo', '7.555')).toBe('al massimo 2 decimali');
    expect(edit('quantita', '3000000000')).toBe('il numero non entra in un int');
    expect(edit('quando', '2026-02-30')).toBe('scrivi data e ora come 2026-12-31 18:30:00');
    expect(edit('quando', '2026-02-28 08:05')).toBe('2026-02-28 08:05:00');
    expect([edit('quantita', ''), edit('cliente', ''), edit('cliente', 'null')]).toEqual([null, '', null]);
  });

  it('un file modificato si scarica e si riapre uguale', async () => {
    const edited = removeRow(addRow(file), 1);
    const reopened = await readSourceFile('b', (await sourceContent(edited)) as Uint8Array);
    expect(reopened).toMatchObject({ kind: 'parquet', columns: file.columns, rows: edited.rows });
    expect(await sourceContent(reopened)).toBe((reopened as ParquetFile).bytes);
  });

  it('un file rovinato dà un errore', async () => {
    await expect(readSourceFile('a.parquet', Uint8Array.of(1, 2, 3))).rejects.toThrow('non è un file Parquet leggibile');
  });

  it('caricandolo si propone la lettura', () => {
    const plan = buildPlan(sourceStatement(file)!, '3.5.3');
    expect([...plan.issues, ...checkSources(plan, EXAMPLES.parquet.files)]).toEqual([]);
  });

  it('i valori annidati si vedono in JSON', () => {
    expect(describeRows(file, 2)[1]!.at(-1)).toEqual({ text: '["negozio", "omaggio"]', isNull: false });
    expect(describeColumns(file).at(-1)).toEqual({ name: 'etichette', type: 'array<string>', nested: true });
  });
});

describe('download', () => {
  it('ogni sorgente si riscrive nel suo formato', async () => {
    const bytes = Uint8Array.of(0, 0xc1, 0xff);
    expect(await sourceContent(await readSourceFile('a.ebc', bytes))).toEqual(bytes);
    const csv = readCsvFile('a.csv', 'id;nome\r\n1;"a"\r\n');
    expect(await sourceContent(csv)).toBe('id;nome\r\n1;"a"\r\n');
    expect(await sourceContent({ ...csv, text: undefined })).toBe('id;nome\n1;a\n');
  });

  it("nell'output null e stringa vuota restano distinti", () => {
    expect(outputCsv(['a', 'b,c'], [['x "y"', null], ['', '1\n2']])).toBe('a,"b,c"\n"x ""y""",\n"","1\n2"\n');
  });
});
