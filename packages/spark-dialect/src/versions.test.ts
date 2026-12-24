import { describe, expect, it } from 'vitest';
import { checkSyntax } from './index';

describe('checkSyntax', () => {
  it('blocca su 3.5.3 la sintassi arrivata con Spark 4', () => {
    const sql = 'SELECT p\nFROM t\nQUALIFY rank() OVER (ORDER BY n) = 1';
    expect(checkSyntax(sql, '3.5.3')).toMatchObject([{ line: 3, message: 'QUALIFY non è disponibile in Spark 3.5.3. Funziona con Spark 4.3.0.' }]);
    expect(checkSyntax(sql, '4.3.0')).toEqual([]);
  });

  it('ignora stringhe, commenti e omonimi', () => {
    expect(checkSyntax("SELECT 'a |> b', t.qualify, a * except -- QUALIFY x\nFROM t", '3.5.3')).toEqual([]);
    expect(checkSyntax('SELECT * FROM a EXCEPT (SELECT * FROM b)', '3.5.3')).toEqual([]);
  });

  it('dichiara ciò che Spark Lab non sa ancora eseguire', () => {
    expect(checkSyntax("EXECUTE IMMEDIATE 'SELECT 1'", '4.3.0')[0]?.message).toContain('Spark Lab');
  });
});
