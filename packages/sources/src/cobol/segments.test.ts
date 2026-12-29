import { describe, expect, it } from 'vitest';
import {
  appendRecord, applyVersion, buildCopybook, checkLayout, createCobolReader, decidingFields, hasOtherData, parseCopybook, readCobolOptions, segmentOptions,
  type LayoutField,
} from '.';

const TEXT = `       01  CLIENTE.
           05  TIPO              PIC X.
           05  CODICE            PIC 9(2).
           05  PERSONA.
               10  NATO-IL       PIC 9(8).
           05  AZIENDA           REDEFINES PERSONA.
               10  DIPENDENTI    PIC S9(8) COMP.
               10  SETTORE       PIC X(8).
           05  SALDO             PIC S9(3) COMP-3.
`;
const MAP = { segment_field: 'TIPO', 'redefine-segment-id-map:0': 'PERSONA => P,D', 'redefine-segment-id-map:1': 'AZIENDA => A' };

function open(values: Record<string, string> = {}, text = TEXT) {
  const parsed = readCobolOptions({ ebcdic_code_page: 'cp1140', ...values });
  if (!parsed.ok) throw new Error(parsed.problem);
  const copybook = parseCopybook(text, parsed.options.copybook);
  const source = { copybook, options: parsed.options, reader: createCobolReader(copybook, parsed.options) };
  const added = appendRecord(new Uint8Array(0), source);
  if (!added.ok) throw new Error(added.problem);
  return { source, bytes: added.bytes, values: (bytes: Uint8Array) => source.reader.fields(bytes).map(({ field, value }) => [field.name, value]) };
}
const done = (result: ReturnType<typeof applyVersion>) => {
  if (!result.ok) throw new Error(result.problem);
  return result.bytes;
};

describe('alternative in un record', () => {
  it('senza un campo che decide si leggono tutte le versioni', () => {
    const { source, bytes } = open();
    const { choices, fields } = source.reader.inspect(bytes);
    expect(choices).toMatchObject([{ start: 3, size: 12, from: 2, to: 5, decider: null, active: null, isRoot: false }]);
    expect(fields).toHaveLength(6);
  });

  it('la versione si sceglie scrivendo il suo valore, e se non ci sono dati parte da zero', () => {
    const { source, bytes, values } = open(MAP);
    expect(source.reader.inspect(bytes).choices[0]).toMatchObject({ from: 2, to: 2, active: null, decider: { value: '' } });
    const company = done(applyVersion(bytes, source, 0, 0, 'AZIENDA', 'choose'));
    expect(values(company)).toEqual([['TIPO', 'A'], ['CODICE', '0'], ['DIPENDENTI', '0'], ['SETTORE', ''], ['SALDO', '0']]);
    expect(source.reader.inspect(company).choices[0]).toMatchObject({ active: 'AZIENDA', versions: [{ ids: ['P', 'D'] }, { ids: ['A'] }] });
  });

  it('i dati già scritti restano finché non si azzera', () => {
    const { source, bytes, values } = open(MAP);
    const written = bytes.slice();
    written.set([0xf1, 0xf9, 0xf8, 0xf4, 0xf0, 0xf3, 0xf1, 0xf2], 3);
    expect(hasOtherData(written, source.reader.inspect(written).choices[0]!, source)).toBe(true);
    const chosen = done(applyVersion(written, source, 0, 0, 'AZIENDA', 'choose'));
    expect(values(chosen)).toContainEqual(['DIPENDENTI', '-235276044']);
    expect(values(done(applyVersion(chosen, source, 0, 0, 'AZIENDA', 'clear')))).toContainEqual(['DIPENDENTI', '0']);
  });

  it('un record troppo corto non si tocca', () => {
    const { source, bytes } = open({ ...MAP, record_format: 'V', is_rdw_big_endian: 'true' });
    const short = Uint8Array.from([0, 3, 0, 0, ...bytes.slice(4, 7)]);
    expect(applyVersion(short, source, 0, 0, 'PERSONA', 'clear')).toMatchObject({ ok: false, problem: expect.stringContaining('finisce prima') });
  });

  it('una lista nel blocco e i campi dopo restano al loro posto', () => {
    const text = `       01  R.
           05  T   PIC X.
           05  A.
               10  X   PIC X(4).
           05  B   REDEFINES A.
               10  N   PIC 9.
               10  L   OCCURS 0 TO 3 TIMES DEPENDING ON N PIC X.
           05  Z   PIC X.
`;
    const { source, bytes } = open({ segment_field: 'T', 'redefine-segment-id-map:0': 'A => A', 'redefine-segment-id-map:1': 'B => B', variable_size_occurs: 'true', record_format: 'V', is_rdw_big_endian: 'true' }, text);
    const chosen = done(applyVersion(bytes, source, 0, 0, 'B', 'choose'));
    const { lists, choices } = source.reader.inspect(chosen.slice(4));
    expect(lists[0]!.choice).toBe(0);
    expect(choices[0]!.active).toBe('B');
    expect(chosen).toHaveLength(bytes.length);
  });
});

describe('campo che decide', () => {
  const { source } = open();
  const [text, number] = decidingFields(source.copybook, source.options);
  const versions = (a: string, b: string) => [{ name: 'PERSONA', values: a }, { name: 'AZIENDA', values: b }];

  it('sono i campi fermi e fuori dalle ridefinizioni', () => {
    expect(decidingFields(source.copybook, source.options).map(({ name }) => name)).toEqual(['TIPO', 'CODICE', 'SALDO']);
    const compact = open({ variable_size_occurs: 'true' }, '       01  R.\n           05  N PIC 9.\n           05  T.\n               10  K PIC X.\n           05  L OCCURS 0 TO 3 TIMES DEPENDING ON N PIC X.\n           05  DOPO PIC X.\n').source;
    expect(decidingFields(compact.copybook, compact.options).map(({ name }) => name)).toEqual(['K']);
  });

  it('i valori si scrivono come li rilegge Cobrix', () => {
    expect(segmentOptions('CODICE', number!.field, versions('01, 7', '30'), source.options)).toEqual({
      ok: true, options: { segment_field: 'CODICE', 'redefine-segment-id-map:0': 'PERSONA => 1,7', 'redefine-segment-id-map:1': 'AZIENDA => 30' },
    });
  });

  it('spiega i valori sbagliati', () => {
    const problem = (field: typeof text, a: string, b: string) => {
      const result = segmentOptions(field!.name, field!.field, versions(a, b), source.options);
      return result.ok ? null : result.problem;
    };
    expect(problem(text, 'P', ' , ')).toBe('Scrivi con quale valore di TIPO vale AZIENDA.');
    expect(problem(text, 'P', 'P')).toBe('Il valore P di TIPO è già usato da PERSONA.');
    expect(problem(number, '1', '01')).toContain('già usato');
    expect(problem(text, 'PERS', 'A')).toContain('al massimo 1 caratteri');
    expect(problem(number, 'P', '1')).toContain('non è un numero');
  });
});

describe('alternative nel tracciato', () => {
  const field = (values: Partial<LayoutField>): LayoutField => ({ id: 0, name: '', kind: 'number', length: 4, decimals: 0, signed: false, min: 0, max: 20, counter: null, fields: [], decider: null, when: '', ...values });
  const version = (name: string, ...fields: LayoutField[]) => field({ kind: 'version', name, fields });
  const long = (letter: string) => letter.repeat(30);

  it('diventano REDEFINES della prima versione', () => {
    const layout = [field({ name: 'tipo', kind: 'text', length: 1 }), field({ kind: 'choice', fields: [version('a', field({ name: 'x' })), version('b', field({ name: 'x', length: 9 })), version('c', field({ name: 'y' }))] }), field({ name: 'fine' })];
    expect(checkLayout(layout)).toBeNull();
    const text = buildCopybook('prova', layout);
    expect(text).toContain('05  A.\n               10  X  PIC 9(4).\n           05  B     REDEFINES A.');
    expect(parseCopybook(text).size).toBe(14);
  });

  it('i nomi lunghi restano nelle 72 colonne', () => {
    const layout = [field({ kind: 'choice', fields: [version(long('A'), field({ name: 'x' })), version(long('B'), field({ name: 'y' }))] })];
    const text = buildCopybook('r', layout);
    expect(Math.max(...text.split('\n').map((line) => line.length))).toBeLessThanOrEqual(72);
    expect(parseCopybook(text).size).toBe(4);
  });

  it('dice cosa manca', () => {
    expect(checkLayout([field({ kind: 'choice', fields: [version('a', field({ name: 'x' }))] })])).toContain('almeno due versioni');
    expect(checkLayout([field({ kind: 'choice', fields: [version('a', field({ name: 'x' })), version('')] })])).toBe('Manca il nome: versione 2 delle alternative.');
    expect(checkLayout([field({ kind: 'choice', fields: [version('a', field({ name: 'x' })), version('b')] })])).toBe('Aggiungi almeno un campo alla versione B.');
    expect(checkLayout([field({ name: 'a' }), field({ kind: 'choice', fields: [version('a', field({ name: 'x' })), version('b', field({ name: 'x' }))] })])).toContain('due campi A');
  });
});
