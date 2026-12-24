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
  return TYPES[type] ?? type.toLowerCase();
}

export const isNumericType = (type: string): boolean => /^(tinyint|smallint|int|bigint|float|double|decimal)/.test(type);
