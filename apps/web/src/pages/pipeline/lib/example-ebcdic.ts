import { encodeValue, findField, parseCopybook, readCobolOptions } from '@spark-lab/sources';
import type { SourceFiles } from './source-files';

// Tracciato e dati inventati.
const COPYBOOK = `      * CONTI: UN RECORD PER CONTO, CON I SUOI MOVIMENTI
       01  CONTO.
           05  NUMERO             PIC 9(6).
           05  TIPO               PIC X.
               88  PERSONA        VALUE 'P'.
               88  AZIENDA        VALUE 'A'.
           05  INTESTATARIO       PIC X(16).
           05  DATI-PERSONA.
               10  NATO-IL        PIC 9(8).
           05  DATI-AZIENDA       REDEFINES DATI-PERSONA.
               10  DIPENDENTI     PIC S9(8) COMP.
               10  SETTORE        PIC X(4).
           05  SALDO              PIC S9(9)V99 COMP-3.
           05  NUM-MOVIMENTI      PIC 9(2).
           05  MOVIMENTI          OCCURS 0 TO 20 TIMES
                                  DEPENDING ON NUM-MOVIMENTI.
               10  DATA-MOV       PIC 9(8).
               10  CAUSALE        PIC X(3).
               10  IMPORTO        PIC S9(7)V99 COMP-3.
`;

type Movement = [date: string, reason: string, amount: string];
type Account = [number: string, name: string, details: { born: string } | { employees: string; sector: string }, balance: string, movements: Movement[]];

const ACCOUNTS: Account[] = [
  ['7', 'Anna Riva', { born: '19840312' }, '2780.50', [['20261202', 'CAR', '480.50'], ['20261210', 'BON', '2300.00']]],
  ['12', 'Officina Serra', { employees: '14', sector: 'MECC' }, '1450.00', [['20261201', 'BON', '1250.00'], ['20261203', 'ATM', '200.00']]],
  ['31', 'Marta Conti', { born: '19790925' }, '3120.75', [['20261204', 'BON', '3120.75']]],
  ['44', 'Forno Gallo', { employees: '6', sector: 'ALIM' }, '610.10', [['20261201', 'CAR', '-35.90'], ['20261207', 'BON', '640.00'], ['20261209', 'CAR', '-4.00']]],
  ['58', 'Irene Fontana', { born: '19910130' }, '0.00', []],
];

/** Scrive i conti come un file del mainframe: EBCDIC, con la lunghezza (RDW) davanti a ogni record. */
function buildFile(): Uint8Array {
  const parsed = readCobolOptions({ ebcdic_code_page: 'cp1140' });
  if (!parsed.ok) throw new Error(parsed.problem);
  const copybook = parseCopybook(COPYBOOK);
  const write = (name: string, value: string): number[] => {
    const field = findField(copybook, name)!;
    const encoded = encodeValue(field.type, field.size, value, parsed.options);
    if (!encoded.ok) throw new Error(`${name}: ${encoded.problem}`);
    return [...encoded.bytes];
  };
  return Uint8Array.from(
    ACCOUNTS.flatMap(([number, name, details, balance, movements]) => {
      const data = [
        ...write('NUMERO', number),
        ...write('TIPO', 'born' in details ? 'P' : 'A'),
        ...write('INTESTATARIO', name),
        ...('born' in details ? write('NATO-IL', details.born) : [...write('DIPENDENTI', details.employees), ...write('SETTORE', details.sector)]),
        ...write('SALDO', balance),
        ...write('NUM-MOVIMENTI', String(movements.length)),
        ...movements.flatMap(([date, reason, amount]) => [...write('DATA-MOV', date), ...write('CAUSALE', reason), ...write('IMPORTO', amount)]),
      ];
      const length = data.length + 4;
      return [length >> 8, length & 0xff, 0, 0, ...data];
    }),
  );
}

export const EBCDIC_EXAMPLE_FILES: SourceFiles = {
  'conti.ebc': { kind: 'ebcdic', name: 'conti.ebc', bytes: buildFile() },
  'conti.cpy': { kind: 'copybook', name: 'conti.cpy', text: COPYBOOK },
};

export const EBCDIC_EXAMPLE_SQL = `-- File EBCDIC con record variabili, letto con il suo copybook (sintassi di Cobrix)
CREATE OR REPLACE TEMP VIEW conti
USING cobol OPTIONS (
  path 'conti.ebc',
  copybook 'conti.cpy',
  ebcdic_code_page 'cp1140',
  record_format 'V',
  is_rdw_big_endian 'true',
  is_rdw_part_of_record_length 'true',
  variable_size_occurs 'true',
  segment_field 'TIPO',
  'redefine-segment-id-map:0' 'DATI-PERSONA => P',
  'redefine-segment-id-map:1' 'DATI-AZIENDA => A');

-- 1. Una riga per movimento (OCCURS)
CREATE OR REPLACE TEMP VIEW movimenti AS
SELECT NUMERO, INTESTATARIO,
       to_date(CAST(m.DATA_MOV AS STRING), 'yyyyMMdd') AS DATA,
       m.CAUSALE, m.IMPORTO
FROM conti
LATERAL VIEW explode(MOVIMENTI) t AS m;

-- 2. Solo le aziende (REDEFINES)
CREATE OR REPLACE TEMP VIEW aziende AS
SELECT NUMERO, INTESTATARIO,
       DATI_AZIENDA.SETTORE, DATI_AZIENDA.DIPENDENTI
FROM conti
WHERE TIPO = 'A';

-- 3. Saldi che non tornano con i movimenti
CREATE OR REPLACE TEMP VIEW differenze AS
SELECT c.NUMERO, c.SALDO, sum(m.IMPORTO) AS MOVIMENTI,
       c.SALDO - sum(m.IMPORTO) AS DIFFERENZA
FROM conti c
JOIN movimenti m ON m.NUMERO = c.NUMERO
GROUP BY c.NUMERO, c.SALDO
HAVING c.SALDO <> sum(m.IMPORTO);
`;
