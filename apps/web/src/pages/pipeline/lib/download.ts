import { fileText } from './file-source';
import type { SourceFile } from './source-files';

/** Il contenuto di una sorgente nel suo formato. Se non è stata modificata è quello caricato. */
export async function sourceContent(file: SourceFile): Promise<string | Uint8Array> {
  if (file.kind === 'csv' || file.kind === 'text') return fileText(file);
  if (file.kind === 'copybook') return file.text;
  if (file.kind === 'ebcdic') return file.bytes;
  if (file.bytes) return file.bytes;
  const { writeParquet } = await import('@spark-lab/sources/parquet');
  return writeParquet(file);
}

/** L'output di uno step in CSV. Come in Spark, null è un campo vuoto e la stringa vuota è "". */
export function outputCsv(columns: readonly string[], rows: readonly (readonly (string | null)[])[]): string {
  const field = (value: string | null) => {
    if (value === null) return '';
    return value === '' || /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  };
  return [columns, ...rows].map((row) => `${row.map(field).join(',')}\n`).join('');
}

/** Con la data, così più copie dello stesso lavoro si distinguono. */
export function projectFileName(now: Date): string {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  return `spark-lab-${day}.zip`;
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
