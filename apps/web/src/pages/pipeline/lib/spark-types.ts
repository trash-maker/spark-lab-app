const TYPES: Record<string, string> = {
  VARCHAR: 'string',
  BOOLEAN: 'boolean',
  TINYINT: 'tinyint',
  SMALLINT: 'smallint',
  INTEGER: 'int',
  BIGINT: 'bigint',
  // DuckDB somma i bigint in 128 bit; in Spark il risultato resta bigint.
  HUGEINT: 'bigint',
  FLOAT: 'float',
  DOUBLE: 'double',
  DATE: 'date',
  TIMESTAMP: 'timestamp',
  BLOB: 'binary',
  '"NULL"': 'void',
};

/** Nome Spark di un tipo DuckDB. */
export function toSparkType(type: string): string {
  if (type.endsWith('[]')) return `array<${toSparkType(type.slice(0, -2))}>`;
  const struct = /^STRUCT\((.*)\)$/s.exec(type)?.[1];
  if (struct !== undefined) return `struct<${splitFields(struct).map(toSparkField).join(',')}>`;
  const map = /^MAP\((.*)\)$/s.exec(type)?.[1];
  if (map !== undefined) return `map<${splitFields(map).map(toSparkType).join(',')}>`;
  return TYPES[type] ?? type.toLowerCase();
}

/** Divide i campi di una STRUCT, senza spezzare i tipi annidati e i nomi tra virgolette. */
function splitFields(text: string): string[] {
  const fields: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  [...text].forEach((char, i) => {
    if (char === '"') quoted = !quoted;
    else if (quoted) return;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      fields.push(text.slice(start, i).trim());
      start = i + 1;
    }
  });
  return [...fields, text.slice(start).trim()];
}

function toSparkField(field: string): string {
  const [, quoted, plain, type = ''] = /^(?:"((?:[^"]|"")*)"|(\S+))\s+(.*)$/s.exec(field) ?? [];
  return `${quoted?.replaceAll('""', '"') ?? plain}:${toSparkType(type)}`;
}

export const isNumericType = (type: string): boolean => /^(tinyint|smallint|int|bigint|float|double|decimal)/.test(type);

/** DuckDB scrive .5 i decimali senza cifre intere, Spark 0.5. */
export const toSparkText = (value: string, sparkType: string): string =>
  sparkType.startsWith('decimal') ? value.replace(/^(-?)\./, '$10.') : value;
