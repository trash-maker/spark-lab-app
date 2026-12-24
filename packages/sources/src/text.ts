export interface TextOptions {
  /** Tutto il file in una riga sola. */
  wholeText?: boolean;
  /** Se manca, le righe finiscono con \n, \r\n o \r. */
  lineSeparator?: string;
}

/** Le righe di un file di testo come le vede il formato text di Spark: quelle vuote restano. */
export function splitText(text: string, { wholeText, lineSeparator }: TextOptions = {}): string[] {
  if (wholeText) return text === '' ? [] : [text];
  const lines = text.split(lineSeparator ?? /\r\n|\n|\r/);
  // Il separatore finale chiude l'ultima riga, non ne apre un'altra.
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
