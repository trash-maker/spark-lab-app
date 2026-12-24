import type { Column, ColumnType, SimpleKind, Value } from '@spark-lab/sources';

const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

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

function sqlType(type: ColumnType): string {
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
function valueText(value: Exclude<Value, null>, type: ColumnType): string {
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

function nestedText(value: Value, type: ColumnType): string {
  if (value === null) return 'NULL';
  return Array.isArray(value) ? valueText(value, type) : quoteText(valueText(value, type));
}

/** Le righe come CSV di soli testi, perché DuckDB le carichi in un colpo solo. */
export function tableForEngine(columns: readonly Column[], rows: readonly Value[][]): string {
  const cell = (value: Value, i: number) => (value === null ? 'NULL' : `"${valueText(value, columns[i]!.type).replaceAll('"', '""')}"`);
  return rows.map((row) => `${row.map(cell).join(',')}\n`).join('');
}

export function tableReadSql(fileName: string, columns: readonly Column[]): string {
  const texts = columns.map((_, i) => `'c${i}': 'VARCHAR'`).join(', ');
  const casts = columns.map(({ name, type }, i) => `CAST(c${i} AS ${sqlType(type)}) AS ${quoteName(name)}`).join(',\n  ');
  return `SELECT\n  ${casts}\nFROM read_csv('${fileName.replaceAll("'", "''")}', auto_detect = false, header = false, columns = {${texts}}, delim = ',', quote = '"', escape = '"', nullstr = 'NULL', allow_quoted_nulls = false, new_line = '\\n', max_line_size = 16777216)`;
}
