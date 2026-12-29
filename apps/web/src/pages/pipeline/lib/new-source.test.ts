import { buildPlan } from '@spark-lab/pipeline';
import { describe, expect, it } from 'vitest';
import { openCobolSource } from './cobol-source';
import { columnActions, newRow, readRows, toRows, type ColumnRow } from './column-rows';
import { deciderFields, layoutActions } from './layout-rows';
import { buildNewSource, changeKind, csvPreview, newDraft, type NewSourceDraft, type NewSourceKind } from './new-source';
import { describeRecord, listRecords } from './record-view';
import { checkSources, readerOf, type SourceFiles } from './source-files';

const EMPTY = buildPlan('', '3.5.3');
const draftOf = (kind: NewSourceKind, patch: Partial<NewSourceDraft> = {}) => ({ ...newDraft(kind, {}), ...patch });
const build = (draft: NewSourceDraft, files: SourceFiles = {}, script = '') => buildNewSource(draft, files, script ? buildPlan(script, '3.5.3') : EMPTY);
const names = (...list: string[]) => list.map((name, i) => newRow(i + 1, name));

/** La lettura generata, eseguita sui file generati, non ha problemi. */
function readBack(source: ReturnType<typeof build>) {
  const files = Object.fromEntries(source.files.map((file) => [file.name, file]));
  const plan = buildPlan(source.sql!, '3.5.3');
  expect([...plan.issues, ...checkSources(plan, files)]).toEqual([]);
  return { files, statement: readerOf(plan, source.files[0]!.name)! };
}

describe('nuova sorgente', () => {
  it('CSV: intestazione, righe vuote e lettura', () => {
    const source = build(draftOf('csv', { name: 'province', columns: names('sigla', 'regione'), emptyRows: 2 }));
    expect(source.problem).toBeNull();
    expect(csvPreview(source.files[0])).toBe('sigla;regione\n;\n;\n');
    expect(source.sql).toBe("CREATE OR REPLACE TEMP VIEW province\nUSING csv OPTIONS (\n  path 'province.csv', header 'true', sep ';');\n");
    readBack(source);
    expect(readBack(build(draftOf('csv', { columns: names('a', 'b'), delimiter: '\t', header: false }))).statement.options).toMatchObject({ sep: '\t', header: 'false' });
  });

  it('CSV: i casi che un CSV non può scrivere', () => {
    expect(build(draftOf('csv', { columns: names('a'), emptyRows: 1 })).problem).toContain('una sola colonna');
    expect(build(draftOf('csv', { columns: names('a', 'b'), emptyRows: 0, header: false })).problem).toContain('almeno una riga');
  });

  it('Parquet: colonne con tipo e righe di null', () => {
    const columns: ColumnRow[] = [{ ...newRow(1, 'id'), kind: 'bigint' }, { ...newRow(2, 'totale'), kind: 'decimal', detail: '9,2' }, { ...newRow(3, 'note'), kind: 'array', detail: 'string' }];
    const source = build(draftOf('parquet', { columns, emptyRows: 1 }));
    expect(source.files[0]).toMatchObject({ kind: 'parquet', columns: [{ type: { kind: 'bigint' } }, { type: { precision: 9, scale: 2 } }, { type: { element: { kind: 'string' } } }], rows: [[null, null, null]] });
    readBack(source);
    expect(build(draftOf('parquet', { columns: [{ ...newRow(1, 'x'), kind: 'decimal', detail: '2,5' }] })).problem).toContain('superare');
  });

  it('EBCDIC: una lista variabile consiglia il formato V, e i record vuoti si rileggono', () => {
    let { layout } = draftOf('ebcdic');
    const act = (run: (actions: ReturnType<typeof layoutActions>) => void) => run(layoutActions(layout, (next) => (layout = next)));
    act((a) => a.onChange(1, { name: 'codice' }));
    act((a) => a.onAdd('list'));
    act((a) => a.onChange(2, { name: 'righe' }));
    act((a) => a.onChange(3, { name: 'importo', kind: 'packed', length: 9, decimals: 2, signed: true }));
    act((a) => a.onAdd('number'));
    act((a) => a.onChange(4, { name: 'fine', kind: 'text', length: 3 }));
    const source = build(draftOf('ebcdic', { name: 'ordini.ebc', layout, emptyRows: 2 }));
    expect(source).toMatchObject({ problem: null, recordFormat: 'V', copybookName: 'ordini.cpy', recordSize: [11, 111] });
    expect(source.copybook).toContain('DEPENDING ON NUM-RIGHE.');
    expect([...source.positions]).toEqual([[1, '1–6'], [2, '9–108'], [3, '1–5'], [4, 'varia']]);
    const { files, statement } = readBack(source);
    expect(statement.options.variable_size_occurs).toBe('true');
    const opened = openCobolSource(statement.options, files);
    if (!opened.ok) throw new Error(opened.problem);
    expect(listRecords(opened, 5)).toMatchObject({ ok: true, count: 2, records: [{ size: 11 }, { size: 11 }] });

    const fixed = build(draftOf('ebcdic', { layout, recordFormat: 'F', emptyRows: 1 }));
    expect(fixed.files[0]).toMatchObject({ bytes: { length: 111 } });
    readBack(fixed);
  });

  it('EBCDIC: copybook incollato', () => {
    const text = '       01  R.\n           05  A  PIC X(4).\n           05  B REDEFINES A PIC 9(4).\n';
    const source = build(draftOf('ebcdic', { copybookText: text, emptyRows: 1 }));
    expect(source).toMatchObject({ problem: null, copybook: null, recordSize: [4, 4] });
    readBack(source);
    expect(build(draftOf('ebcdic', { copybookText: '01 A PIC' })).problem).toContain('Copybook');
    expect(build(draftOf('ebcdic', { copybookText: ' ' })).problem).toContain('Incolla');
  });

  it('nomi già presi, da file e da viste', () => {
    const files: SourceFiles = { 'nuovo.csv': { kind: 'text', name: 'nuovo.csv', text: '' } };
    expect(newDraft('parquet', files).name).toBe('nuovo2.parquet');
    expect(build(draftOf('text'), { 'nuovo.txt': { kind: 'text', name: 'nuovo.txt', text: '' } }).problem).toContain('C’è già');
    expect(build(draftOf('text', { name: 'a/b.txt' })).problem).toContain('senza cartelle');
    expect(build(draftOf('text'), {}, 'CREATE TEMP VIEW nuovo AS SELECT 1').sql).toContain('VIEW nuovo_2\n');
    expect(build(draftOf('text'), {}, "CREATE TEMP VIEW x USING text OPTIONS (path 'nuovo.txt')").sql).toBeNull();
    expect(changeKind(draftOf('csv', { name: 'a.csv' }), 'ebcdic').name).toBe('a.ebc');
    expect(changeKind(draftOf('csv', { name: 'a.dat' }), 'ebcdic').name).toBe('a.dat');
  });
});

describe('tabella delle colonne', () => {
  const run = (rows: ColumnRow[], act: (actions: ReturnType<typeof columnActions>) => void) => {
    let next = rows;
    act(columnActions(rows, (changed) => (next = changed)));
    return next;
  };

  it('incollando un elenco si riempiono più righe', () => {
    expect(run(names('', 'z'), (a) => expect(a.onPasteNames(1, 'a, b\n"c d"\n')).toBe(true)).map((row) => row.name)).toEqual(['a', 'b', 'c d', 'z']);
    expect(run(names(''), (a) => expect(a.onPasteNames(1, 'uno solo')).toBe(false))).toHaveLength(1);
  });

  it('una colonna del file si toglie e si ripristina, e gli spostamenti la saltano', () => {
    const rows = toRows([{ name: 'a', type: { kind: 'int' } }, { name: 'b', type: { kind: 'string' } }, { name: 'c', type: { kind: 'struct', fields: [{ name: 'x', type: { kind: 'int' } }] } }], true);
    const removed = run(rows, (a) => a.onRemove(2));
    expect(readRows(removed)).toMatchObject({ ok: true, columns: [{ name: 'a' }, { name: 'c', type: { kind: 'struct' } }] });
    expect(readRows(run(removed, (a) => a.onMove(3, -1)))).toMatchObject({ columns: [{ name: 'c' }, { name: 'a' }] });
    expect(readRows(run(removed, (a) => a.onRestore(2)))).toMatchObject({ columns: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] });
    expect(readRows(names('a', 'A'))).toMatchObject({ ok: false });
  });
});

describe('alternative nel tracciato', () => {
  /** TIPO, le alternative PERSONA e AZIENDA, SALDO. */
  function layout() {
    let fields: NewSourceDraft['layout'] = newDraft('ebcdic', {}).layout;
    const act = () => layoutActions(fields, (next) => (fields = next));
    act().onChange(1, { name: 'cod_tipo', kind: 'text', length: 1 });
    act().onAdd('choice');
    const [person, company] = fields[1]!.fields;
    act().onChange(person!.id, { name: 'persona', when: 'P' });
    act().onChange(person!.fields[0]!.id, { name: 'nato_il', length: 8 });
    act().onChange(company!.id, { name: 'azienda', when: 'A, S' });
    act().onChange(company!.fields[0]!.id, { name: 'settore', kind: 'text', length: 4 });
    act().onAdd('number');
    act().onChange(fields[2]!.id, { name: 'saldo' });
    return { get fields() { return fields; }, act };
  }

  it('generano copybook e opzioni di segmento', () => {
    const { fields } = layout();
    expect(fields[1]!.decider).toBe(1);
    const source = build(draftOf('ebcdic', { name: 'clienti', layout: fields }));
    expect(source.problem).toBeNull();
    expect(source.sql).toContain("segment_field 'COD-TIPO',\n  'redefine-segment-id-map:0' 'PERSONA => P',\n  'redefine-segment-id-map:1' 'AZIENDA => A,S');");
    const [, choice, balance] = fields;
    expect([choice!, ...choice!.fields, balance!].map(({ id }) => source.positions.get(id))).toEqual(['2–9', '2–9', '2–5', '10–15']);
    const { files, statement } = readBack(source);
    const opened = openCobolSource(statement.options, files);
    if (!opened.ok) throw new Error(opened.problem);
    expect(describeRecord(opened, 0)[1]).toMatchObject({ kind: 'choice', choice: { active: null, decider: { name: 'COD_TIPO', value: '' } } });
  });

  it('spiegano cosa manca', () => {
    const { fields } = layout();
    const problem = (changed: NewSourceDraft['layout']) => build(draftOf('ebcdic', { layout: changed })).problem;
    const choice = fields[1]!;
    const patch = (values: Partial<typeof choice>) => [fields[0]!, { ...choice, ...values }, fields[2]!];
    expect(problem(patch({ decider: 99 }))).toBe('Scegli il campo che decide tra le alternative.');
    expect(problem(patch({ fields: choice.fields.map((version) => ({ ...version, when: 'P' })) }))).toContain('già usato');
    expect(problem(patch({ decider: null, fields: choice.fields.map((version) => ({ ...version, when: '' })) }))).toBeNull();
    // Un omonimo dentro una versione: Cobrix troverebbe comunque il primo, quello giusto.
    expect(problem(patch({ fields: choice.fields.map((version) => ({ ...version, fields: [{ ...version.fields[0]!, name: 'cod-tipo' }] })) }))).toBeNull();
  });

  it('un secondo blocco nasce senza un campo che decide', () => {
    const made = layout();
    made.act().onAdd('choice');
    expect(made.fields[3]!.decider).toBeNull();
    made.act().onAdd('version', made.fields[3]!.id);
    expect(made.fields[3]!.fields).toHaveLength(3);
    const ids = JSON.stringify(made.fields).match(/"id":\d+/g)!;
    expect(new Set(ids).size).toBe(ids.length);
    expect(deciderFields(made.fields).map((field) => field.name)).toEqual(['cod_tipo', 'saldo']);
  });
});
