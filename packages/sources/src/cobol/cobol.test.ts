import { describe, expect, it } from 'vitest';
import { appendRecord, blankRecord, buildCopybook, checkLayout, createCobolReader, duplicateRecord, editList, encodeValue, guessRecordFormat, looksLikeCopybook, parseCopybook, readCobolOptions, removeRecord, toHex, type LayoutField, type ListAction } from '.';

const COPYBOOK = `
       01  REC.
           05  TIPO     PIC X(2).
           05  IMPORTO  PIC S9(3)V99 COMP-3.
           05  QTA      PIC S9(4) COMP.
`;

const bytes = (hex: string) => Uint8Array.from(hex.replaceAll(' ', '').match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

function reader(options: Record<string, string> = {}, copybook = COPYBOOK) {
  const result = readCobolOptions(options);
  if (!result.ok) throw new Error(result.problem);
  return { options: result.options, ...createCobolReader(parseCopybook(copybook, result.options.copybook), result.options) };
}

const A = 'C1C1 12345C 0001';
const B = 'C2C2 00100D FFFF';

describe('copybook', () => {
  it('spiega gli errori con la riga', () => {
    expect(() => parseCopybook('       01  R.\n           05  A PIC Q(2).\n')).toThrow('riga 2 del copybook: PIC Q(2) non è gestito');
    expect(() => parseCopybook(`       01  R.\n           05  CAMPO${' '.repeat(50)}PIC X(12).\n`)).toThrow('riga 2 del copybook: il testo supera la colonna 72');
  });

  it('si riconosce dal testo', () => {
    expect(looksLikeCopybook(COPYBOOK)).toBe(true);
    expect(looksLikeCopybook('id;nome\n1;Anna\n')).toBe(false);
  });
});

describe('opzioni', () => {
  it('rifiuta quelle che non gestisce', () => {
    const problem = (options: Record<string, string>) => {
      const result = readCobolOptions(options);
      return result.ok ? null : result.problem;
    };
    expect(problem({ path: 'a', copybook: 'b', record_format: 'VB' })).toBeNull();
    expect(problem({ file_start_offset: '10' })).toContain('file_start_offset non è ancora supportata');
    expect(problem({ record_format: 'D' })).toContain("record_format 'D'");
    expect(problem({ is_rdw_big_endian: 'sì' })).toContain('true o false');
    expect(problem({ record_length: '10', record_length_field: 'LUNG' })).toContain('insieme');
  });
});

describe('scrittura dei valori', () => {
  const [tipo, importo, qta] = reader()
    .fields(bytes(A))
    .map(({ field }) => field);
  const write = (field: typeof tipo, text: string) => {
    const result = encodeValue(field!.type, field!.size, text, reader({ ebcdic_code_page: 'cp1140' }).options);
    return result.ok ? toHex(result.bytes) : result.problem;
  };

  it('produce i byte del tipo COBOL', () => {
    expect(write(tipo, 'A')).toBe('C140');
    expect(write(importo, '-1.5')).toBe('00150D');
    expect(write(qta, '-2')).toBe('FFFE');
  });

  it('spiega perché un valore non entra', () => {
    expect(write(tipo, 'ABC')).toBe('al massimo 2 caratteri');
    expect(write(tipo, '日')).toBe('la code page cp1140 non ha il carattere «日»');
    expect(write(importo, '1.234')).toBe('al massimo 2 decimali');
    expect(write(importo, '1234')).toBe('il numero non entra in 5 cifre');
    expect(write(qta, 'due')).toBe('«due» non è un numero');
  });
});

it('un numero troppo grande per la colonna è null, o un errore in modalità ANSI', () => {
  const { rows } = reader({}, '       01  R.\n           05  N PIC S9(1)V9 COMP.\n');
  expect(rows(bytes('0063 0FFF'))).toEqual([['9.9'], [null]]);
  expect(() => rows(bytes('0063 0FFF'), true)).toThrow('N: 409.5 non entra in decimal(2,1)');
});

describe('record', () => {
  const [a, b] = [A, B].map((hex) => hex.replaceAll(' ', '')) as [string, string];
  const edit = (hex: string, options: Record<string, string>) => {
    const source = bytes(hex);
    const { split, options: parsed } = reader(options);
    return {
      remove: (i: number) => toHex(removeRecord(source, split(source), i, parsed)),
      duplicate: (i: number) => toHex(duplicateRecord(source, split(source), i, parsed)),
    };
  };

  it('si tolgono e si duplicano, a lunghezza fissa', () => {
    expect(edit(a + b, {}).remove(0)).toBe(b);
    expect(edit(a + b, {}).duplicate(0)).toBe(a + a + b);
  });

  it('nei blocchi si aggiorna la lunghezza', () => {
    const vb = { record_format: 'VB', is_bdw_big_endian: 'true', is_rdw_big_endian: 'true' };
    const [ra, rb] = [`00070000${a}`, `00070000${b}`];
    expect(edit(`00160000${ra}${rb}`, vb).remove(1)).toBe(`000B0000${ra}`);
    expect(edit(`000B0000${ra}`, vb).duplicate(0)).toBe(`00160000${ra}${ra}`);
    expect(edit(`000B0000${ra}000B0000${rb}`, vb).remove(0)).toBe(`000B0000${rb}`);
  });

  it('il formato si riconosce dalle intestazioni', () => {
    const copybook = parseCopybook(COPYBOOK);
    const guess = (hex: string) => guessRecordFormat(bytes(hex), copybook);
    expect(guess(a + b)).toEqual({});
    expect(guess(`000B0000${a}000B0000${b}`)).toEqual({ record_format: 'V', is_rdw_big_endian: 'true', is_rdw_part_of_record_length: 'true' });
    expect(guess(`00070000${a}00070000${b}`)).toEqual({ record_format: 'V', is_rdw_big_endian: 'true' });
    expect(guess(`07000000${a}`)).toEqual({ record_format: 'V' });
    expect(guess(`001A0000000B0000${a}000B0000${b}`)).toMatchObject({ record_format: 'VB', bdw_adjustment: '-4', rdw_adjustment: '-4' });
  });

  it('un file che non torna con il copybook è un errore', () => {
    expect(() => reader().rows(bytes(`${a}00`))).toThrow('non è un multiplo del record da 7');
    expect(() => reader({ record_format: 'V' }).rows(bytes(`00000000${a}`))).toThrow('RDW');
  });
});

describe('liste', () => {
  const LISTS = `
       01  R.
           05  ID     PIC X.
           05  N      PIC 9.
           05  L      OCCURS 0 TO 3 TIMES DEPENDING ON N.
               10  C  PIC X.
               10  V  PIC S9(3) COMP-3.
           05  FINE   PIC X.
`;
  // A, due elementi (B=12, C=-3), Z.
  const two = 'C1F2C2012CC3003DE9';
  const one = 'C1F1C3003DE9';
  const three = 'C1F3C2012CC3003D40000CE9';
  const list = (hex: string, options: Record<string, string>, action: ListAction, { copybook = LISTS, index = 0, id = 0 } = {}) => {
    const parsed = readCobolOptions(options);
    if (!parsed.ok) throw new Error(parsed.problem);
    const layout = parseCopybook(copybook, parsed.options.copybook);
    const result = editList(bytes(hex), { copybook: layout, options: parsed.options, reader: createCobolReader(layout, parsed.options) }, index, id, action);
    return result.ok ? toHex(result.bytes) : result.problem;
  };
  const compact = { variable_size_occurs: 'true' };
  const remove: ListAction = { kind: 'remove', element: 0 };
  const add: ListAction = { kind: 'add' };

  it('aggiunge, toglie, duplica, sposta e svuota gli elementi', () => {
    expect(list(two, compact, add)).toBe(three);
    expect(list(two, compact, remove)).toBe(one);
    expect(list(one, compact, remove)).toBe('C1F0E9');
    expect(list('C1F0E9', compact, add)).toBe('C1F140000CE9');
    expect(list(one, compact, { kind: 'duplicate', element: 0 })).toBe('C1F2C3003DC3003DE9');
    expect(list(two, compact, { kind: 'up', element: 1 })).toBe('C1F2C3003DC2012CE9');
    expect(list(two, compact, { kind: 'down', element: 0 })).toBe('C1F2C3003DC2012CE9');
    expect(list(two, compact, { kind: 'clear', element: 1 })).toBe('C1F2C2012C40000CE9');
  });

  it('gli altri record non cambiano', () => {
    expect(list(one + two + one, compact, remove, { index: 1 })).toBe(one + one + one);
  });

  it('rispetta i limiti del copybook', () => {
    expect(list(three, compact, add)).toBe('L ha già il massimo di 3 elementi.');
    const fixed = LISTS.replace('0 TO 3 TIMES DEPENDING ON N', '2 TIMES');
    expect(list('C1F0C2012CC3003DE9', {}, add, { copybook: fixed })).toBe('L ha sempre 2 elementi.');
    expect(list('C1F0C2012CC3003DE9', {}, remove, { copybook: fixed })).toBe('L ha sempre 2 elementi.');
    expect(list('C1F0C2012CC3003DE9', {}, { kind: 'clear', element: 0 }, { copybook: fixed })).toBe('C1F040000CC3003DE9');
    expect(list(one, compact, remove, { copybook: LISTS.replace('0 TO', '1 TO') })).toBe('L deve avere almeno 1 elemento.');
  });

  it('con lo spazio massimo riservato cambia solo il contatore', () => {
    expect(list('C1F2C2012CC3003DFFFFFFE9', {}, add)).toBe('C1F3C2012CC3003D40000CE9');
    expect(list('C1F2C2012CC3003DFFFFFFE9', {}, remove)).toBe('C1F1C3003D404040FFFFFFE9');
  });

  it('aggiorna le intestazioni di record e di blocco', () => {
    const variable = { ...compact, record_format: 'V', is_rdw_big_endian: 'true' };
    expect(list(`00090000${two}00060000${one}`, variable, add)).toBe(`000C0000${three}00060000${one}`);
    expect(list(`000D0000${two}`, { ...variable, is_rdw_part_of_record_length: 'true' }, remove)).toBe(`000A0000${one}`);
    expect(list(`00000900${two}`, { ...compact, record_format: 'V' }, add)).toBe(`00000C00${three}`);
    const blocks = { ...compact, record_format: 'VB', is_rdw_big_endian: 'true', is_bdw_big_endian: 'true' };
    expect(list(`000D0000${'00090000'}${two}`, blocks, add)).toBe(`00100000${'000C0000'}${three}`);
  });

  it('aggiorna il campo con la lunghezza del record', () => {
    const copybook = LISTS.replace('05  ID     PIC X.', '05  LUNG   PIC 9(2).');
    expect(list('F1F0F2C2012CC3003DE9', { ...compact, record_length_field: 'LUNG' }, add, { copybook })).toBe('F1F3F3C2012CC3003D40000CE9');
  });

  it('un record a lunghezza fissa usa il riempimento in coda', () => {
    const padded = { variable_size_occurs: 'pad_record' };
    expect(list(`${two}404040`, padded, add)).toBe(three);
    expect(list(three, padded, remove)).toBe('C1F2C3003D40000CE9404040');
    expect(list(two, { ...padded, record_length: '9' }, add)).toBe('Nel record da 9 byte non c’è spazio per un altro elemento.');
  });

  it('rinuncia se la modifica sposterebbe altri campi', () => {
    const shared = LISTS.replace('05  FINE   PIC X.', '05  M PIC X OCCURS 0 TO 3 TIMES DEPENDING ON N.');
    expect(list('C1F1C3003DE9', compact, add, { copybook: shared })).toContain('condivide spazio o contatore con L');
  });

  it('gestisce le liste dentro altre liste', () => {
    const nested = `
       01  R.
           05  N      PIC 9.
           05  L      OCCURS 0 TO 3 TIMES DEPENDING ON N.
               10  K  PIC 9.
               10  P  PIC X OCCURS 1 TO 3 TIMES DEPENDING ON K.
           05  FINE   PIC X.
`;
    // Due elementi: [A], [B, C].
    const data = 'F2F1C1F2C2C3E9';
    expect(list(data, compact, add, { copybook: nested })).toBe('F3F1C1F2C2C3F140E9');
    expect(list(data, compact, add, { copybook: nested, id: 1 })).toBe('F2F2C140F2C2C3E9');
    expect(list(data, compact, remove, { copybook: nested, id: 2 })).toBe('F2F1C1F1C3E9');
    expect(list(data, compact, { kind: 'up', element: 1 }, { copybook: nested })).toBe('F2F2C2C3F1C1E9');
  });

  it('un record vuoto si rilegge', () => {
    const { options, fields } = reader(compact, LISTS);
    expect(toHex(blankRecord(parseCopybook(LISTS), options))).toBe('40F040');
    expect(fields(blankRecord(parseCopybook(LISTS), options)).map(({ value }) => value)).toEqual(['', '0', '']);
    expect(blankRecord(parseCopybook(LISTS), reader({}, LISTS).options)).toHaveLength(parseCopybook(LISTS).size);
  });
});

describe('record nuovi', () => {
  const COPYBOOK = `
       01  R.
           05  A      PIC X(3).
           05  B      PIC 9(2).
`;
  const append = (hex: string, options: Record<string, string>, copybook = COPYBOOK) => {
    const parsed = readCobolOptions(options);
    if (!parsed.ok) throw new Error(parsed.problem);
    const layout = parseCopybook(copybook, parsed.options.copybook);
    const result = appendRecord(bytes(hex), { copybook: layout, options: parsed.options, reader: createCobolReader(layout, parsed.options) });
    return result.ok ? toHex(result.bytes) : result.problem;
  };
  const blank = '404040F0F0';

  it('scrive il record con le intestazioni del formato', () => {
    expect(append('', {})).toBe(blank);
    expect(append(blank, {})).toBe(blank + blank);
    expect(append('', { record_length: '7' })).toBe(`${blank}4040`);
    expect(append('', { record_format: 'V', is_rdw_big_endian: 'true', is_rdw_part_of_record_length: 'true' })).toBe(`00090000${blank}`);
    expect(append('', { record_format: 'V' })).toBe(`05000000${blank}`);
    expect(append('', { record_format: 'VB', is_rdw_big_endian: 'true', is_bdw_big_endian: 'true' })).toBe(`00090000${'00050000'}${blank}`);
    expect(append('', { record_format: 'VB' })).toBe(`00000900${'05000000'}${blank}`);
    expect(append('', { record_format: 'FB', is_bdw_big_endian: 'true' })).toBe(`00050000${blank}`);
  });

  it('rifiuta se l’ultimo record è incompleto', () => {
    expect(append('00090000C1', { record_format: 'V', is_rdw_big_endian: 'true' })).toContain('incompleto');
  });
});

describe('copybook dalla tabella', () => {
  const field = (values: Partial<LayoutField>): LayoutField => ({ id: 0, name: '', kind: 'number', length: 1, decimals: 0, signed: false, min: 0, max: 20, counter: null, fields: [], decider: null, when: '', ...values });
  const layout = [
    field({ name: 'codice', length: 6 }),
    field({ name: 'nominativo', kind: 'text', length: 20 }),
    field({ name: 'saldo', kind: 'packed', length: 11, decimals: 2, signed: true }),
    field({
      name: 'movimenti', kind: 'list', counter: 'num movimenti',
      fields: [field({ name: 'data_mov', length: 8 }), field({ name: 'causale', kind: 'text', length: 3 }), field({ name: 'importo', kind: 'packed', length: 9, decimals: 2, signed: true })],
    }),
  ];

  it('scrive un copybook che si rilegge con le stesse dimensioni', () => {
    expect(checkLayout(layout)).toBeNull();
    const text = buildCopybook('conti2', layout);
    expect(text).toBe(`       01  CONTI2.
           05  CODICE         PIC 9(6).
           05  NOMINATIVO     PIC X(20).
           05  SALDO          PIC S9(9)V99 COMP-3.
           05  NUM-MOVIMENTI  PIC 9(2).
           05  MOVIMENTI      OCCURS 0 TO 20 TIMES
                              DEPENDING ON NUM-MOVIMENTI.
               10  DATA-MOV  PIC 9(8).
               10  CAUSALE   PIC X(3).
               10  IMPORTO   PIC S9(7)V99 COMP-3.
`);
    expect(parseCopybook(text).size).toBe(354);
  });

  it('non supera la colonna 72 nemmeno con i nomi più lunghi', () => {
    const long = (letter: string) => letter.repeat(30);
    const wide = [
      field({ name: long('A'), kind: 'list', max: 99999, counter: long('B'), fields: [field({ name: long('C'), kind: 'packed', length: 18, decimals: 7, signed: true })] }),
      field({ name: long('D'), kind: 'binary', length: 4, decimals: 4, signed: true }),
    ];
    expect(checkLayout(wide)).toBeNull();
    const text = buildCopybook('2024 vendite è', wide);
    expect(Math.max(...text.split('\n').map((line) => line.length))).toBeLessThanOrEqual(72);
    expect(parseCopybook(text).size).toBe(5 + 99999 * 10 + 2);
  });

  it('spiega cosa manca', () => {
    expect(checkLayout([])).toContain('almeno un campo');
    expect(checkLayout([field({})])).toBe('Manca il nome: campo 1.');
    expect(checkLayout([field({ name: 'città' })])).toContain('non è un nome COBOL');
    expect(checkLayout([field({ name: 'a' }), field({ name: 'A' })])).toContain('due campi A');
    expect(checkLayout([field({ name: 'a', length: 19 })])).toContain('18 cifre');
    expect(checkLayout([field({ name: 'a', length: 2, decimals: 3 })])).toContain('decimali');
    expect(checkLayout([field({ name: 'a', kind: 'list' })])).toContain('alla lista A');
    expect(checkLayout([field({ name: 'a', kind: 'list', counter: 'n', fields: [field({ name: 'n' })] })])).toContain('contatore N');
  });
});
