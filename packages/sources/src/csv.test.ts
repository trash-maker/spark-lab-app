import { describe, expect, it } from 'vitest';
import { formatCsv, guessDelimiter, parseCsv } from './index';

describe('csv', () => {
  it('legge virgolette, separatori nel campo e fine riga Windows', () => {
    expect(parseCsv('\uFEFFid;nome\r\n1;"Rossi; Anna"\r\n2;"detto ""Gino"""\r\n', { delimiter: ';' })).toEqual([
      ['id', 'nome'],
      ['1', 'Rossi; Anna'],
      ['2', 'detto "Gino"'],
    ]);
  });

  it('conserva i campi vuoti e salta le righe vuote', () => {
    expect(parseCsv('a,,c\n\n,,\nultima', { delimiter: ',' })).toEqual([['a', '', 'c'], ['', '', ''], ['ultima']]);
  });

  it('scrive ciò che poi rilegge', () => {
    const rows = [['a;b', 'c"d'], ['riga\ndoppia', '']];
    expect(parseCsv(formatCsv(rows, { delimiter: ';' }), { delimiter: ';' })).toEqual(rows);
  });

  it('riconosce il separatore', () => {
    expect(guessDelimiter('a;b;c,d\n1;2;3')).toBe(';');
    expect(guessDelimiter('a,b\n')).toBe(',');
  });
});
