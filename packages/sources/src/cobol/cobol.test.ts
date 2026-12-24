import { describe, expect, it } from 'vitest';
import { createCobolReader, duplicateRecord, encodeValue, guessRecordFormat, looksLikeCopybook, parseCopybook, readCobolOptions, removeRecord, toHex } from '.';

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
