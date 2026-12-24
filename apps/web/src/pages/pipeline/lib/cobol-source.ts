import {
  createCobolReader,
  duplicateColumn,
  parseCopybook,
  readCobolOptions,
  type CobolOptions,
  type CobolReader,
  type Copybook,
} from '@spark-lab/sources';
import { fileNameOf, type EbcdicFile, type SourceFiles } from './source-files';

/** Nomi del formato di Cobrix, la libreria con cui Spark legge i file dei mainframe. */
export const COBOL_FORMATS: readonly string[] = ['cobol', 'za.co.absa.cobrix.spark.cobol.source'];

export interface CobolSource {
  file: EbcdicFile;
  copybook: Copybook;
  options: CobolOptions;
  reader: CobolReader;
}

type Opened = ({ ok: true } & CobolSource) | { ok: false; problem: string };

const failed = (problem: string): Opened => ({ ok: false, problem });

/** Prepara la lettura di un file EBCDIC a partire dalle opzioni dell'istruzione, o spiega cosa manca. */
export function openCobolSource(options: Record<string, string>, files: SourceFiles): Opened {
  const parsed = readCobolOptions(options);
  if (!parsed.ok) return failed(`${parsed.problem}.`);
  if (!options.path) return failed("manca l'opzione path.");
  const name = fileNameOf(options.path);
  const file = files[name];
  if (!file) return failed(`carica il file ${name}.`);
  if (file.kind !== 'ebcdic') return failed(`${name} non è un file EBCDIC.`);

  let text = options.copybook_contents;
  if (text === undefined) {
    if (!options.copybook) return failed("manca l'opzione copybook.");
    const copybookName = fileNameOf(options.copybook);
    const copybook = files[copybookName];
    if (!copybook) return failed(`carica il copybook ${copybookName}.`);
    if (copybook.kind !== 'copybook') return failed(`${copybookName} non è un copybook.`);
    text = copybook.text;
  }
  try {
    const copybook = parseCopybook(text, parsed.options.copybook);
    const reader = createCobolReader(copybook, parsed.options);
    const duplicate = duplicateColumn(reader.columns);
    if (duplicate) return failed(`il copybook ha due campi ${duplicate} nello stesso gruppo: dai nomi diversi.`);
    return { ok: true, file, copybook, options: parsed.options, reader };
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
}
