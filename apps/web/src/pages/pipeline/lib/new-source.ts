import type { PipelinePlan } from '@spark-lab/pipeline';
import {
  appendRecord, blankRecord, buildCopybook, checkLayout, cobolName, createCobolReader, decidingFields, duplicateColumn, formatCsv, parseCopybook, readCobolOptions, segmentOptions,
  type LayoutField,
} from '@spark-lab/sources';
import { newRow, readRows, type ColumnRow } from './column-rows';
import { bytePositions, newLayout, withCounters } from './layout-rows';
import { readerOf, readStatement, viewNameFor, type SourceFile, type SourceFiles } from './source-files';

export type NewSourceKind = 'csv' | 'parquet' | 'ebcdic' | 'text';

/** Quello che si sceglie per creare un file, prima di crearlo. */
export interface NewSourceDraft {
  kind: NewSourceKind;
  name: string;
  /** Righe o record vuoti da mettere subito nel file. */
  emptyRows: number;
  addRead: boolean;
  delimiter: string;
  header: boolean;
  columns: ColumnRow[];
  /** null: come il file, con estensione .cpy. */
  copybookName: string | null;
  /** null: quello consigliato per il tracciato. */
  recordFormat: 'F' | 'V' | null;
  codePage: string;
  layout: LayoutField[];
  /** Il copybook scritto a mano; null se lo si compone con la tabella. */
  copybookText: string | null;
}

export interface NewSource {
  /** Cosa manca per creare il file. */
  problem: string | null;
  files: SourceFile[];
  /** La lettura da aggiungere allo script; null se lo script legge già un file con questo nome. */
  sql: string | null;
  copybookName: string;
  /** Il copybook generato dalla tabella, se è completa. */
  copybook: string | null;
  recordFormat: 'F' | 'V';
  hasVariableList: boolean;
  /** Byte di un record: minimi e massimi. */
  recordSize: [number, number] | null;
  positions: ReadonlyMap<number, string>;
}

export const EXTENSIONS: Record<NewSourceKind, string> = { csv: '.csv', parquet: '.parquet', ebcdic: '.ebc', text: '.txt' };

const MAX_EMPTY_ROWS = 1000;

const baseName = (name: string) => name.replace(/\.[^.]*$/, '');

export function newDraft(kind: NewSourceKind, files: SourceFiles): NewSourceDraft {
  const isFree = (base: string) => !Object.keys(files).some((name) => baseName(name) === base);
  let base = 'nuovo';
  for (let i = 2; !isFree(base); i += 1) base = `nuovo${i}`;
  return {
    kind, name: base + EXTENSIONS[kind], emptyRows: 1, addRead: true, delimiter: ';', header: true, columns: [newRow(1)],
    copybookName: null, recordFormat: null, codePage: 'cp1140', layout: newLayout(), copybookText: null,
  };
}

/** Cambiando formato cambia anche l'estensione, se era quella proposta. */
export function changeKind(draft: NewSourceDraft, kind: NewSourceKind): NewSourceDraft {
  const { name } = draft;
  return { ...draft, kind, name: name.endsWith(EXTENSIONS[draft.kind]) ? baseName(name) + EXTENSIONS[kind] : name };
}

export function buildNewSource(draft: NewSourceDraft, files: SourceFiles, plan: PipelinePlan): NewSource {
  const typed = draft.name.trim();
  const name = typed === '' || /\.[^.]+$/.test(typed) ? typed : typed + EXTENSIONS[draft.kind];
  const contents = draft.kind === 'ebcdic' ? ebcdicFiles(draft, name) : tableFiles(draft, name);
  const names = [name, ...(draft.kind === 'ebcdic' ? [contents.copybookName] : [])];
  const taken = names.find((other) => files[other] !== undefined);
  const wrongName = names.find((other) => other === '' || /[\\/]/.test(other) || other.startsWith('.'));
  const problem =
    wrongName !== undefined ? 'Scrivi il nome del file, senza cartelle.'
    : taken !== undefined ? `C’è già una sorgente ${taken}: scegli un altro nome.`
    : names.length === 2 && names[0] === names[1] ? 'Il file e il suo copybook devono avere nomi diversi.'
    : !Number.isInteger(draft.emptyRows) || draft.emptyRows < 0 || draft.emptyRows > MAX_EMPTY_ROWS ? `Le righe vuote iniziali vanno da 0 a ${MAX_EMPTY_ROWS}.`
    : null;
  const view = viewNameFor(name, new Set(plan.nodes.map((node) => node.id)));
  return {
    ...contents,
    problem: problem ?? contents.problem,
    files: problem ? [] : contents.files,
    sql: readerOf(plan, name) ? null : readStatement(view, contents.format, contents.options),
  };
}

type Contents = Omit<NewSource, 'sql'> & { format: string; options: Record<string, string> };

const NO_RECORDS = { copybookName: '', copybook: null, recordFormat: 'F', hasVariableList: false, recordSize: null, positions: new Map() } as const;

function tableFiles({ kind, emptyRows, delimiter, header, columns }: NewSourceDraft, name: string): Contents {
  const base = { ...NO_RECORDS, problem: null, options: { path: name } };
  const count = Number.isInteger(emptyRows) ? Math.max(0, Math.min(emptyRows, MAX_EMPTY_ROWS)) : 0;
  if (kind === 'text') return { ...base, format: 'text', files: [{ kind, name, text: '' }] };
  // In un CSV i tipi non esistono: conta solo il nome.
  const read = readRows(kind === 'csv' ? columns.map((row) => ({ ...row, kind: 'string', detail: '' })) : columns);
  if (kind === 'parquet') {
    if (!read.ok) return { ...base, format: 'parquet', problem: read.problem, files: [] };
    const rows = Array.from({ length: count }, () => read.columns.map(() => null));
    return { ...base, format: 'parquet', files: [{ kind, name, columns: read.columns, rows, bytes: null }] };
  }
  const options = { path: name, header: String(header), sep: delimiter };
  if (!read.ok) return { ...base, format: 'csv', options, problem: read.problem, files: [] };
  const rows = [...(header ? [read.columns.map((column) => column.name)] : []), ...Array.from({ length: count }, () => read.columns.map(() => ''))];
  const problem =
    read.columns.length === 1 && count > 0 ? 'Con una sola colonna una riga vuota in un CSV non esiste: metti 0 righe vuote iniziali.'
    : rows.length === 0 ? 'Senza intestazione serve almeno una riga: Spark conta le colonne sulla prima.'
    : null;
  return { ...base, format: 'csv', options, problem, files: [{ kind: 'csv', name, delimiter, rows }] };
}

export const csvPreview = (file: SourceFile | undefined): string => (file?.kind === 'csv' ? formatCsv(file.rows.slice(0, 6), file) : '');

function ebcdicFiles(draft: NewSourceDraft, name: string): Contents {
  const { layout, copybookText, codePage, emptyRows } = draft;
  const typed = draft.copybookName?.trim();
  const copybookName = typed === undefined ? `${baseName(name)}.cpy` : typed === '' || /\.[^.]+$/.test(typed) ? typed : `${typed}.cpy`;
  const options: Record<string, string> = { path: name, copybook: copybookName, ebcdic_code_page: codePage };
  const fields = withCounters(layout);
  const problem = copybookText === null ? checkLayout(fields) : null;
  const text = copybookText ?? (problem ? null : buildCopybook(baseName(name), fields));
  const hasListInTable = layout.some((field) => field.kind === 'list' && field.counter !== null);
  const failed = (reason: string): Contents => ({
    ...NO_RECORDS, format: 'cobol', problem: reason, files: [], options, copybookName, copybook: copybookText === null ? text : null,
    recordFormat: draft.recordFormat ?? (hasListInTable ? 'V' : 'F'), hasVariableList: hasListInTable,
  });
  if (text === null) return failed(problem!);
  if (text.trim() === '') return failed('Incolla il copybook del file.');
  try {
    let copybook = parseCopybook(text);
    const recordFormat = draft.recordFormat ?? (copybook.hasCounters ? 'V' : 'F');
    if (recordFormat === 'V') {
      Object.assign(options, { record_format: 'V', is_rdw_big_endian: 'true', is_rdw_part_of_record_length: 'true' });
      if (copybook.hasCounters) options.variable_size_occurs = 'true';
    }
    let parsed = readCobolOptions(options);
    if (!parsed.ok) return failed(`${parsed.problem}.`);
    const choice = copybookText === null ? layout.find((field) => field.kind === 'choice' && field.decider !== null) : undefined;
    if (choice) {
      const name = cobolName(layout.find((field) => field.id === choice.decider)?.name ?? '').replaceAll('-', '_');
      if (name === '') return failed('Scegli il campo che decide tra le alternative.');
      const decider = decidingFields(copybook, parsed.options).find((other) => other.name === name);
      if (!decider) return failed(`${cobolName(name)} non può decidere tra le alternative: serve un intero o un testo con un nome unico, prima delle liste variabili.`);
      const segments = segmentOptions(cobolName(name), decider.field, choice.fields.map((version) => ({ name: cobolName(version.name), values: version.when })), parsed.options);
      if (!segments.ok) return failed(segments.problem);
      Object.assign(options, segments.options);
      parsed = readCobolOptions(options);
      if (!parsed.ok) return failed(`${parsed.problem}.`);
      copybook = parseCopybook(text, parsed.options.copybook);
    }
    const reader = createCobolReader(copybook, parsed.options);
    const duplicate = duplicateColumn(reader.columns);
    if (duplicate) return failed(`Il copybook ha due campi ${duplicate} nello stesso gruppo: dai nomi diversi.`);
    let bytes: Uint8Array = new Uint8Array(0);
    for (let i = 0; i < Math.min(emptyRows, MAX_EMPTY_ROWS); i += 1) {
      const added = appendRecord(bytes, { copybook, options: parsed.options, reader });
      if (!added.ok) return failed(added.problem);
      bytes = added.bytes;
    }
    const isCompact = parsed.options.variableOccurs !== 'max_size';
    return {
      format: 'cobol', problem: null, options, copybookName, copybook: copybookText === null ? text : null,
      files: [{ kind: 'ebcdic', name, bytes }, { kind: 'copybook', name: copybookName, text }],
      recordFormat, hasVariableList: copybook.hasCounters,
      recordSize: [blankRecord(copybook, parsed.options).length, copybook.size],
      positions: copybookText === null ? bytePositions(layout, copybook, isCompact) : NO_RECORDS.positions,
    };
  } catch (error) {
    return failed(`Copybook: ${error instanceof Error ? error.message : String(error)}.`);
  }
}
