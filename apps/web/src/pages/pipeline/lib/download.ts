import { formatCsv } from '@spark-lab/sources';
import type { SourceFile } from './source-files';

/** Il contenuto di una sorgente nel suo formato: di un EBCDIC, gli stessi byte del file. */
export function sourceContent(file: SourceFile): string | Uint8Array {
  if (file.kind === 'csv') return formatCsv(file.rows, file);
  return file.kind === 'copybook' ? file.text : file.bytes;
}

/** L'output di uno step in CSV. Come in Spark, null è un campo vuoto e la stringa vuota è "". */
export function outputCsv(columns: readonly string[], rows: readonly (readonly (string | null)[])[]): string {
  const field = (value: string | null) => {
    if (value === null) return '';
    return value === '' || /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  };
  return [columns, ...rows].map((row) => `${row.map(field).join(',')}\n`).join('');
}

export function downloadFile(name: string, content: string | Uint8Array): void {
  // Un tipo generico: con text/plain alcuni browser cambiano l'estensione.
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Il browser legge l'indirizzo dopo il clic: revocarlo subito può annullare il download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
