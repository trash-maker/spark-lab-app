import type { ColumnType, SimpleKind, Value } from '@spark-lab/sources';

export const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

const SQL_TYPES: Record<SimpleKind, string> = {
  string: 'VARCHAR',
  boolean: 'BOOLEAN',
  tinyint: 'TINYINT',
  smallint: 'SMALLINT',
  int: 'INTEGER',
  bigint: 'BIGINT',
  float: 'FLOAT',
  double: 'DOUBLE',
  binary: 'BLOB',
  date: 'DATE',
  // La sessione è sempre in UTC: con o senza fuso il valore è lo stesso.
  timestamp: 'TIMESTAMP',
  timestamp_ntz: 'TIMESTAMP',
};

/** Il tipo di DuckDB. */
export function sqlType(type: ColumnType): string {
  switch (type.kind) {
    case 'array':
      return `${sqlType(type.element)}[]`;
    case 'map':
      return `MAP(${sqlType(type.key)}, ${sqlType(type.value)})`;
    case 'struct':
      return `STRUCT(${type.fields.map((field) => `${quoteName(field.name)} ${sqlType(field.type)}`).join(', ')})`;
    case 'decimal':
      return `DECIMAL(${type.precision},${type.scale})`;
    default:
      return SQL_TYPES[type.kind];
  }
}

const quoteText = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;

/** Un valore nella forma testuale che DuckDB converte in liste, struct e map. */
export function valueText(value: Exclude<Value, null>, type: ColumnType): string {
  if (!Array.isArray(value)) return type.kind === 'binary' ? value.replace(/../g, '\\x$&') : value;
  switch (type.kind) {
    case 'array':
      return `[${value.map((item) => nestedText(item, type.element)).join(', ')}]`;
    case 'struct':
      return `{${value.map((item, i) => `${quoteText(type.fields[i]!.name)}: ${nestedText(item, type.fields[i]!.type)}`).join(', ')}}`;
    case 'map':
      return `{${value.map((entry) => `${nestedText(entry![0] as Value, type.key)}=${nestedText(entry![1] as Value, type.value)}`).join(', ')}}`;
    default:
      return '';
  }
}

/** Negli elementi annidati DuckDB conta anche le parentesi dentro ai testi, e si perde: in quel caso tutto l'elemento va tra virgolette. */
const hasQuotedBracket = (text: string) => (text.match(/"(?:[^"\\]|\\.)*"/gs) ?? []).some((quoted) => /[[\]{}()]/.test(quoted));

function nestedText(value: Value, type: ColumnType): string {
  if (value === null) return 'NULL';
  const text = valueText(value, type);
  return Array.isArray(value) && !hasQuotedBracket(text) ? text : quoteText(text);
}
