/** Impostazioni del motore: niente estensioni scaricate dalla rete a insaputa dell'utente. */
export const ENGINE_SETTINGS: readonly string[] = [
  'SET autoinstall_known_extensions = false',
  'SET autoload_known_extensions = false',
];

/**
 * Macro DuckDB che riproducono il comportamento di Spark dove i due motori divergono.
 * `translate.py` le richiama al posto delle espressioni originali; vanno create all'avvio.
 */
export const COMPAT_MACROS: readonly string[] = [
  // Spark tronca (12.7 → 12), DuckDB arrotonda (→ 13).
  `CREATE OR REPLACE MACRO spark_whole(x) AS trunc(TRY_CAST(x AS DECIMAL(38, 10)))`,
  `CREATE OR REPLACE MACRO spark_whole_ansi(x) AS CASE
     WHEN typeof(x) = 'VARCHAR' AND NOT regexp_full_match(trim(CAST(x AS VARCHAR)), '[+-]?[0-9]+')
     THEN error('[CAST_INVALID_INPUT] Il valore ''' || CAST(x AS VARCHAR) || ''' non è un numero intero valido.')
     ELSE trunc(CAST(x AS DECIMAL(38, 10))) END`,
  `CREATE OR REPLACE MACRO spark_nonzero(x) AS CASE WHEN x = 0 THEN error('[DIVIDE_BY_ZERO] Divisione per zero.') ELSE x END`,
  // In Spark gli indici degli array partono da 0, in DuckDB da 1 (e i negativi contano dal fondo).
  `CREATE OR REPLACE MACRO spark_index(a, i) AS CASE WHEN i >= 0 THEN list_extract(a, i + 1) END`,
  `CREATE OR REPLACE MACRO spark_index_ansi(a, i) AS CASE
     WHEN i < 0 OR i >= len(a) THEN error('[INVALID_ARRAY_INDEX] Indice ' || i || ' fuori da un array di ' || len(a) || ' elementi.')
     ELSE list_extract(a, i + 1) END`,
  // Senza ANSI la dimensione di un array nullo è -1.
  `CREATE OR REPLACE MACRO spark_size(a) AS coalesce(array_length(a), -1)`,
  `CREATE OR REPLACE MACRO spark_size_ansi(a) AS array_length(a)`,
  // explode_outer tiene una riga anche per gli array vuoti o nulli.
  `CREATE OR REPLACE MACRO spark_outer(a) AS CASE WHEN len(a) > 0 THEN a ELSE [NULL] END`,
  // Un testo e il suo tipo bastano a ricostruire il valore: le funzioni in JavaScript ricevono solo testi.
  `CREATE OR REPLACE MACRO spark_to_json(x, settings) AS spark_write_json(CAST(x AS VARCHAR), typeof(x), settings)`,
  `CREATE OR REPLACE MACRO pmod(a, b) AS ((a % b) + b) % b`,
  `CREATE OR REPLACE MACRO substring_index(s, d, n) AS CASE
     WHEN n > 0 THEN list_reduce(string_split(s, d)[1:n], lambda a, b : a || d || b)
     WHEN n < 0 THEN list_reduce(string_split(s, d)[n:], lambda a, b : a || d || b) ELSE '' END`,
  `CREATE OR REPLACE MACRO format_number(x, n) AS format('{:,.' || n || 'f}', CAST(x AS DOUBLE))`,
];
