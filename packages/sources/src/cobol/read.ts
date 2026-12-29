import type { Column, ColumnType, Value } from '../columns';
import { findField, type Copybook, type ElementaryField, type Field } from './copybook';
import type { CobolOptions } from './options';
import { countOccurs, occursCount, splitRecords, type RecordSplit } from './records';
import { decodeValue, integerBits } from './values';

/** Un campo elementare trovato in un record. */
export interface FieldReading {
  field: ElementaryField;
  /** Nomi dei gruppi che lo contengono, con l'indice (da 1) se si ripetono. */
  path: string[];
  /** Posizione nei dati del record. */
  start: number;
  value: string | null;
  /** La lista (OCCURS) più interna che lo contiene: posizione tra le liste del record e numero dell'elemento, da 0. */
  list: { id: number; element: number } | null;
}

/** Un OCCURS trovato in un record, con gli elementi presenti. */
export interface ListReading {
  field: Field;
  path: string[];
  start: number;
  elements: { start: number; end: number }[];
  /** Quanti campi elementari vengono prima della lista. */
  after: number;
  counter: { field: ElementaryField; start: number } | null;
  /** Le alternative che la contengono: posizione tra quelle del record. */
  choice: number | null;
}

/** Un blocco di ridefinizioni trovato in un record: più versioni degli stessi byte. */
export interface ChoiceReading {
  start: number;
  /** Byte della versione più lunga. */
  size: number;
  /** I campi elementari letti nel blocco: dal primo compreso all'ultimo escluso. */
  from: number;
  to: number;
  /** Le versioni, con i valori del campo segmento che le attivano. */
  versions: { field: Field; ids: string[] }[];
  /** Il campo segmento, se decide quale versione leggere. */
  decider: { field: ElementaryField; value: string } | null;
  /** La versione che vale in questo record, se la decide il campo segmento. */
  active: string | null;
  /** I record di livello 01 che si ridefiniscono non possono essere segmenti. */
  isRoot: boolean;
}

/** Quello che si trova in un record, nell'ordine in cui compare. */
export interface RecordReading {
  fields: FieldReading[];
  lists: ListReading[];
  choices: ChoiceReading[];
}

export interface CobolReader {
  columns: Column[];
  split: (bytes: Uint8Array) => RecordSplit;
  /**
   * Le righe di tutto il file, con i filtri sui segmenti applicati. Un numero che non entra nella sua
   * colonna decimale diventa null, oppure un errore in modalità ANSI, come in Spark.
   */
  rows: (bytes: Uint8Array, ansi?: boolean) => Value[][];
  /** I campi di un record, uno per uno, per mostrarli e modificarli. */
  fields: (record: Uint8Array) => FieldReading[];
  /** I campi di un record insieme alle sue liste e alle sue alternative. */
  inspect: (record: Uint8Array) => RecordReading;
}

const RECORD_ID_COLUMNS: Column[] = [
  { name: 'File_Id', type: { kind: 'int' } },
  { name: 'Record_Id', type: { kind: 'bigint' } },
  { name: 'Record_Byte_Length', type: { kind: 'int' } },
];

function elementaryType({ type }: ElementaryField, options: CobolOptions): ColumnType {
  if (type.kind === 'float') return { kind: type.double ? 'double' : 'float' };
  if (type.kind === 'text') return { kind: type.encoding === 'raw' ? 'binary' : 'string' };
  const { digits, scale, scaleFactor, usage, signed } = type;
  if (scale !== 0 || scaleFactor !== 0) {
    const precision = digits + Math.abs(scaleFactor);
    return { kind: 'decimal', precision, scale: scaleFactor > 0 ? 0 : scaleFactor < 0 ? precision : scale };
  }
  if (options.displayAsText) return { kind: 'string' };
  if (options.exactIntegers) return { kind: 'decimal', precision: digits, scale: 0 };
  // Un binario senza segno può superare le sue cifre: Cobrix sceglie la colonna più larga.
  const widened = !signed && (usage === 'COMP' || usage === 'COMP-5' || usage === 'COMP-9');
  if (digits === 18 && widened) return { kind: 'decimal', precision: 20, scale: 0 };
  if (digits === 9 && widened) return { kind: 'bigint' };
  const bits = integerBits(digits);
  return bits === null ? { kind: 'decimal', precision: digits, scale: 0 } : { kind: bits === 32 ? 'int' : 'bigint' };
}

function toColumn(field: Field, options: CobolOptions): Column {
  const type: ColumnType =
    field.kind === 'group'
      ? { kind: 'struct', fields: field.children.filter((child) => !child.filler).map((child) => toColumn(child, options)) }
      : elementaryType(field, options);
  return { name: field.name, type: field.occurs ? { kind: 'array', element: type } : type };
}

/** Il valore arrotondato ai decimali della colonna, o null se non ci entra. */
function fitDecimal(text: string | null, { precision, scale }: { precision: number; scale: number }): string | null {
  if (text === null) return null;
  const negative = text.startsWith('-');
  const [integers = '', decimals = ''] = text.replace('-', '').split('.');
  let digits = integers + decimals.slice(0, scale).padEnd(scale, '0');
  if (/^[5-9]/.test(decimals.slice(scale))) digits = (BigInt(digits) + 1n).toString();
  digits = digits.replace(/^0+/, '');
  if (digits.length > precision) return null;
  const padded = digits.padStart(scale + 1, '0');
  const split = padded.length - scale;
  return `${negative && digits !== '' ? '-' : ''}${padded.slice(0, split)}${scale > 0 ? `.${padded.slice(split)}` : ''}`;
}

export function createCobolReader(copybook: Copybook, options: CobolOptions): CobolReader {
  const { roots, flat } = copybook;
  const keepRoot = options.keepRoot && !flat;
  const visible = roots.filter((root) => !root.filler);
  const rootColumns = visible.map((root) => toColumn(root, options));
  const columns = keepRoot || flat ? rootColumns : rootColumns.flatMap(({ type }) => (type.kind === 'struct' ? type.fields : []));
  const columnTypes = new Map<Field, ColumnType>();
  const collect = (field: Field) => {
    if (field.kind === 'group') field.children.forEach(collect);
    else columnTypes.set(field, elementaryType(field, options));
  };
  roots.forEach(collect);

  const segmentField = options.segmentField === null ? null : findField(copybook, options.segmentField);
  if (options.segmentField !== null && !segmentField) throw new Error(`Il campo ${options.segmentField} di segment_field non è nel copybook.`);
  if (segmentField?.occurs) throw new Error(`Il campo ${segmentField.name} di segment_field si ripete.`);

  const readField = (field: ElementaryField, start: number, record: Uint8Array, ansi = false): string | null => {
    // Un testo può essere tagliato dalla fine del record, un numero no.
    const end = start + field.size;
    if (field.type.kind === 'text' ? start > record.length : end > record.length) return null;
    const value = decodeValue(field.type, record.subarray(start, end), options);
    const type = columnTypes.get(field)!;
    if (type.kind !== 'decimal') return value;
    const fitted = fitDecimal(value, type);
    if (ansi && value !== null && fitted === null)
      throw new Error(`[NUMERIC_VALUE_OUT_OF_RANGE] ${field.name}: ${value} non entra in decimal(${type.precision},${type.scale}).`);
    return fitted;
  };

  const segmentOf = (record: Uint8Array): string => (segmentField ? (readField(segmentField, segmentField.offset, record) ?? '').trim() : '');

  /** Il blocco di ridefinizioni che inizia dal primo dei campi. */
  const describeChoice = (fields: Field[], start: number, from: number, record: Uint8Array, segment: string | undefined, isRoot: boolean): ChoiceReading => {
    const last = fields.findIndex((field) => !field.isRedefined);
    const versions = fields.slice(0, last < 0 ? undefined : last + 1).map((field) => {
      const ids = field.kind === 'group' && field.segment ? [...options.copybook.segments].filter(([, group]) => group === field.name).map(([id]) => id) : [];
      return { field, ids };
    });
    const isDecided = segmentField !== null && versions.some(({ ids }) => ids.length > 0);
    return {
      start, size: fields[0]!.totalSize, from, to: from, versions, isRoot,
      decider: isDecided ? { field: segmentField, value: segmentOf(record) } : null,
      active: (isDecided && versions.find(({ field }) => field.name === segment)?.field.name) || null,
    };
  };

  /** Legge un record; se c'è `found`, ci raccoglie quello che incontra. */
  const readRecord = (record: Uint8Array, ansi: boolean, found?: RecordReading): Value[] => {
    const counters = new Map<string, number>();
    const counterReadings = new Map<string, ListReading['counter']>();
    let list: FieldReading['list'] = null;
    let choice: number | null = null;
    const segment = options.copybook.segments.size > 0 ? options.copybook.segments.get(segmentOf(record)) : undefined;
    const compact = options.variableOccurs !== 'max_size';

    const readFields = (fields: Field[], from: number, path: string[]): { length: number; values: Value[] } => {
      let at = from;
      const values: Value[] = [];
      let opened: ChoiceReading | null = null;
      for (const [i, field] of fields.entries()) {
        // Delle alternative dentro altre alternative si mostrano solo i campi.
        if (found && field.isRedefined && field.redefines === null && list === null && choice === null) {
          opened = describeChoice(fields.slice(i), at, found.fields.length, record, segment, path.length === 0 && !flat);
          choice = found.choices.push(opened) - 1;
        }
        const { length, value } = field.occurs ? readArray(field, at, path) : readOne(field, at, path);
        if (!field.isRedefined) at += field.redefines !== null && !field.occurs ? field.totalSize : length;
        if (!field.filler) values.push(value);
        if (opened && !field.isRedefined) {
          opened.to = found!.fields.length;
          opened = null;
          choice = null;
        }
      }
      return { length: at - from, values };
    };

    const readElement = (field: Field, from: number, path: string[], suffix = ''): { length: number; value: Value } => {
      if (field.kind === 'group') {
        const { length, values } = readFields(field.children, from, found ? [...path, field.name + suffix] : path);
        return { length, value: values };
      }
      const value = readField(field, from, record, ansi);
      found?.fields.push({ field, path: suffix ? [...path, field.name + suffix] : path, start: from, value, list });
      if (field.isCounter) {
        countOccurs(field.name, value, counters);
        counterReadings.set(field.name, { field, start: from });
      }
      return { length: field.size, value };
    };

    const readOne = (field: Field, from: number, path: string[]) => {
      if (field.kind === 'group' && field.segment && field.name.toUpperCase() !== (segment ?? '').toUpperCase()) return { length: field.totalSize, value: null };
      const { length, value } = readElement(field, from, path);
      return { length: field.kind === 'elementary' ? field.totalSize : length, value };
    };

    const readArray = (field: Field, from: number, path: string[]) => {
      const count = occursCount(field, counters);
      const value: Value[] = [];
      let at = from;
      const outer = list;
      const id = found?.lists.length ?? 0;
      const elements: ListReading['elements'] = [];
      found?.lists.push({ field, path, start: from, elements, after: found.fields.length, counter: counterReadings.get(field.occurs!.dependingOn ?? '') ?? null, choice });
      for (let i = 0; i < count; i += 1) {
        list = { id, element: i };
        const element = readElement(field, at, path, `(${i + 1})`);
        elements.push({ start: at, end: at + element.length });
        at += element.length;
        value.push(element.value);
      }
      list = outer;
      return { length: compact ? at - from : field.totalSize, value };
    };

    const values = readFields(roots, 0, []).values;
    // I record di livello 01 stanno uno dopo l'altro: senza la radice le loro colonne si affiancano.
    return keepRoot || flat ? values : values.flatMap((value) => (Array.isArray(value) ? value : []));
  };

  const inspect: CobolReader['inspect'] = (record) => {
    const found: RecordReading = { fields: [], lists: [], choices: [] };
    readRecord(record, false, found);
    return found;
  };

  return {
    columns: options.recordId ? [...RECORD_ID_COLUMNS, ...columns] : columns,
    split: (bytes) => splitRecords(bytes, copybook, options),
    rows: (bytes, ansi = false) => {
      const rows: Value[][] = [];
      splitRecords(bytes, copybook, options).records.forEach(({ start, end }, i) => {
        const record = bytes.subarray(start, end);
        if (options.segmentFilter && !options.segmentFilter.includes(segmentOf(record))) return;
        const values = readRecord(record, ansi);
        rows.push(options.recordId ? ['0', String(i), String(record.length), ...values] : values);
      });
      return rows;
    },
    fields: (record) => inspect(record).fields,
    inspect,
  };
}
