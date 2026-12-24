import { EBCDIC_EXAMPLE_FILES, EBCDIC_EXAMPLE_SQL } from './example-ebcdic';
import { PARQUET_EXAMPLE_FILES, PARQUET_EXAMPLE_SQL } from './example-parquet';
import { readCsvFile, type SourceFiles } from './source-files';

// Dati inventati.
const CLIENTI = `id;nome;provincia
C00007;Anna Riva;MI
C00012;Luca Serra;TO
C00031;Marta Conti;RM
C00044;Paolo Gallo;MI
C00058;Irene Fontana;NA
`;

const MOVIMENTI = `id;cliente;importo;data;causale
1;C00012;1250.00;20261201;BON
2;C00044;-35.90;20261201;CAR
3;C00007;480.50;20261202;CAR
4;C00099;99.99;20261203;CAR
5;C00012;200.00;20261203;ATM
6;C00031;3120.75;20261204;BON
7;C00058;75.20;20261205;CAR
8;C00044;640.00;20261207;BON
9;C00071;150.00;20261209;ATM
10;C00007;2300.00;20261210;BON
`;

export const EXAMPLE_FILES: SourceFiles = {
  'movimenti.csv': readCsvFile('movimenti.csv', MOVIMENTI),
  'clienti.csv': readCsvFile('clienti.csv', CLIENTI),
};

export const EXAMPLE_SQL = `-- Sorgenti: senza inferSchema le colonne sono stringhe
CREATE OR REPLACE TEMP VIEW movimenti
USING csv OPTIONS (path 'movimenti.csv', header 'true', sep ';');

CREATE OR REPLACE TEMP VIEW clienti
USING csv OPTIONS (path 'clienti.csv', header 'true', sep ';');

-- 1. Tipi e soli importi positivi
CREATE OR REPLACE TEMP VIEW mov_clean AS
SELECT id, cliente,
       CAST(importo AS DECIMAL(9,2)) AS importo,
       to_date(data, 'yyyyMMdd') AS data, causale
FROM movimenti
WHERE CAST(importo AS DECIMAL(9,2)) > 0;

-- 2. Anagrafica del cliente
CREATE OR REPLACE TEMP VIEW arricchiti AS
SELECT m.*, c.nome, c.provincia
FROM mov_clean m
LEFT JOIN clienti c ON m.cliente = c.id;

-- 3. Movimenti senza anagrafica
CREATE OR REPLACE TEMP VIEW scarti AS
SELECT id, cliente, importo
FROM arricchiti
WHERE nome IS NULL;

-- 4. Totali per provincia
CREATE OR REPLACE TEMP VIEW report AS
SELECT provincia, count(*) AS movimenti,
       sum(importo) AS totale,
       rank() OVER (ORDER BY sum(importo) DESC) AS pos
FROM arricchiti
WHERE nome IS NOT NULL
GROUP BY provincia
ORDER BY pos;
`;

export interface Example {
  label: string;
  sql: string;
  files: SourceFiles;
}

export const EXAMPLES = {
  csv: { label: 'Esempio CSV', sql: EXAMPLE_SQL, files: EXAMPLE_FILES },
  ebcdic: { label: 'Esempio EBCDIC', sql: EBCDIC_EXAMPLE_SQL, files: EBCDIC_EXAMPLE_FILES },
  parquet: { label: 'Esempio Parquet', sql: PARQUET_EXAMPLE_SQL, files: PARQUET_EXAMPLE_FILES },
} satisfies Record<string, Example>;

export type ExampleId = keyof typeof EXAMPLES;
