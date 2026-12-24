export interface CsvOptions {
  delimiter: string;
}

/** Legge un CSV (RFC 4180: campi tra virgolette, "" come virgoletta) in righe di campi. */
export function parseCsv(text: string, { delimiter }: CsvOptions): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;

  const endRow = () => {
    row.push(field);
    field = '';
    // Le righe vuote non sono record.
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n') endRow();
    else if (char === '\r' && input[i + 1] === '\n') continue;
    else field += char;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** Riscrive le righe in CSV, usando le virgolette solo dove servono. */
export function formatCsv(rows: readonly (readonly string[])[], { delimiter }: CsvOptions): string {
  const quote = (field: string) =>
    field.includes(delimiter) || /["\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
  return rows.map((row) => `${row.map(quote).join(delimiter)}\n`).join('');
}

/** Separatore più probabile, dalla prima riga del file. */
export function guessDelimiter(text: string): string {
  const firstLine = text.split('\n', 1)[0] ?? '';
  const count = (delimiter: string) => firstLine.split(delimiter).length;
  return [';', '\t', '|'].reduce((best, candidate) => (count(candidate) > count(best) ? candidate : best), ',');
}
