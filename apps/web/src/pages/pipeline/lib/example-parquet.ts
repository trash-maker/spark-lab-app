import type { SourceFiles } from './source-files';

// Dati inventati.
const VENDITE: [id: string, articolo: string, quantita: string, prezzo: string, quando: string, cliente: string | null, etichette: string[]][] = [
  ['1', 'A10', '2', '12.50', '2026-12-01 09:12:00', 'Anna Riva', ['web']],
  ['2', 'B20', '1', '240.00', '2026-12-01 11:40:30', 'Luca Serra', ['negozio', 'omaggio']],
  ['3', 'A10', '5', '12.50', '2026-12-02 16:05:10', null, []],
  ['4', 'C30', '3', '8.90', '2026-12-03 10:00:00', 'Marta Conti', ['web', 'urgente']],
  ['5', 'B20', '2', '235.00', '2026-12-03 18:21:45', 'Anna Riva', ['web']],
];

const LOG = `2026-12-01 09:12:01 INFO  vendita=1 consegna=ok
2026-12-01 11:41:00 WARN  vendita=2 consegna=ritardo
2026-12-02 16:05:12 INFO  vendita=3 consegna=ok
-- riavvio del servizio --
2026-12-03 10:00:02 ERROR vendita=4 consegna=fallita
2026-12-03 18:21:50 INFO  vendita=5 consegna=ok
`;

export const PARQUET_EXAMPLE_FILES: SourceFiles = {
  'vendite.parquet': {
    kind: 'parquet',
    name: 'vendite.parquet',
    columns: [
      { name: 'id', type: { kind: 'bigint' } },
      { name: 'articolo', type: { kind: 'string' } },
      { name: 'quantita', type: { kind: 'int' } },
      { name: 'prezzo', type: { kind: 'decimal', precision: 9, scale: 2 } },
      { name: 'quando', type: { kind: 'timestamp' } },
      { name: 'cliente', type: { kind: 'string' } },
      { name: 'etichette', type: { kind: 'array', element: { kind: 'string' } } },
    ],
    rows: VENDITE,
    bytes: null,
  },
  'consegne.log': { kind: 'text', name: 'consegne.log', text: LOG },
};

export const PARQUET_EXAMPLE_SQL = `-- Parquet: nomi e tipi delle colonne sono già nel file
CREATE OR REPLACE TEMP VIEW vendite
USING parquet OPTIONS (path 'vendite.parquet');

-- Testo: una riga del file per ogni riga, nella colonna value
CREATE OR REPLACE TEMP VIEW log_consegne
USING text OPTIONS (path 'consegne.log');

-- 1. I campi si estraggono dal testo
CREATE OR REPLACE TEMP VIEW consegne AS
SELECT CAST(regexp_extract(value, 'vendita=([0-9]+)', 1) AS BIGINT) AS id,
       regexp_extract(value, 'consegna=([a-z]+)', 1) AS esito,
       to_date(substring(value, 1, 10)) AS giorno
FROM log_consegne
WHERE value LIKE '%vendita=%';

-- 2. Una riga per etichetta
CREATE OR REPLACE TEMP VIEW etichette AS
SELECT e AS etichetta, count(*) AS vendite
FROM vendite
LATERAL VIEW explode(etichette) t AS e
GROUP BY e
ORDER BY vendite DESC, etichetta;

-- 3. Vendite da ricontrollare
CREATE OR REPLACE TEMP VIEW da_controllare AS
SELECT v.id, v.articolo, v.cliente, c.esito,
       v.quantita * v.prezzo AS importo
FROM vendite v
JOIN consegne c ON c.id = v.id
WHERE c.esito <> 'ok'
ORDER BY importo DESC;
`;
