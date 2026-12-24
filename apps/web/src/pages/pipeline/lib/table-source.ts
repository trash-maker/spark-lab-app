import type { Column, Value } from '@spark-lab/sources';
import { quoteName, sqlType, valueText } from '@spark-lab/spark-dialect';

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
