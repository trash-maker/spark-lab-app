import { findField, type Copybook, type Field } from './copybook';
import type { CobolOptions } from './options';
import { decodeValue } from './values';

/** Un record nel file: l'intestazione di lunghezza (RDW), se c'è, sta tra `head` e `start`. */
export interface RecordSpan {
  head: number;
  start: number;
  end: number;
  /** Blocco di appartenenza, per i formati a blocchi con intestazione. */
  block: number | null;
}

export interface RecordSplit {
  records: RecordSpan[];
  /** Posizione delle intestazioni di blocco (BDW). */
  blocks: number[];
}

const HEADER = 4;

function headerError(kind: string, bytes: Uint8Array, at: number): Error {
  const found = [...bytes.subarray(at, at + HEADER)].join(',');
  return new Error(`${kind} non valida alla posizione ${at} (${found}): controlla record_format, ordine dei byte e correzione della lunghezza`);
}

/** Lunghezza dei dati dichiarata da un'intestazione di record. */
function rdwLength(bytes: Uint8Array, at: number, { bigEndian, includesHeader, adjustment }: CobolOptions['rdw']): number {
  const byte = (i: number) => bytes[at + i] ?? 0;
  const from = byte(0) === 0 && byte(1) === 0 ? 2 : 0;
  const length = bigEndian ? byte(from) * 256 + byte(from + 1) : byte(from + 1) * 256 + byte(from);
  return length + adjustment - (includesHeader ? HEADER : 0);
}

/** Lunghezza dei dati dichiarata da un'intestazione di blocco, normale o estesa. */
function bdwLength(bytes: Uint8Array, at: number, { bigEndian, adjustment }: CobolOptions['bdw']): number {
  const ordered = [...bytes.subarray(at, at + HEADER)];
  if (!bigEndian) ordered.reverse();
  const [a = 0, b = 0, c = 0, d = 0] = ordered;
  if (a >= 0x80) return (a & 0x7f) * 2 ** 24 + b * 65536 + c * 256 + d + adjustment;
  return c !== 0 || d !== 0 ? -1 : a * 256 + b + adjustment;
}

/** Divide il file in record come fa Cobrix. Lancia un errore se il formato non torna con i dati. */
export function splitRecords(bytes: Uint8Array, copybook: Copybook, options: CobolOptions): RecordSplit {
  const { recordFormat, recordLengthField, variableOccurs, recordLength } = options;
  if (recordFormat === 'V') return splitVariable(bytes, options);
  if (recordFormat === 'VB') return splitVariableBlocks(bytes, options);
  if (recordFormat === 'FB') return splitFixedBlocks(bytes, copybook, options);
  if (recordLengthField !== null) return { records: splitByField(bytes, copybook, options), blocks: [] };
  if (variableOccurs === 'shift_record' && copybook.hasCounters) return { records: splitCompact(bytes, copybook, options), blocks: [] };

  const length = recordLength ?? copybook.size;
  // Quando legge un record alla volta, Cobrix accetta un ultimo record incompleto; altrimenti è un errore.
  const oneByOne = variableOccurs !== 'max_size' || options.recordId;
  if (!oneByOne && bytes.length % length !== 0)
    throw new Error(`Il file è di ${bytes.length} byte, che non è un multiplo del record da ${length}: controlla il copybook o record_format.`);
  const records: RecordSpan[] = [];
  for (let at = 0; at < bytes.length; at += length) records.push(span(at, at, at + length, bytes));
  return { records, blocks: [] };
}

const span = (head: number, start: number, end: number, bytes: Uint8Array, block: number | null = null): RecordSpan => ({
  head,
  start,
  end: Math.min(end, bytes.length),
  block,
});

function splitVariable(bytes: Uint8Array, options: CobolOptions): RecordSplit {
  const records: RecordSpan[] = [];
  for (let at = 0; at + HEADER <= bytes.length; ) {
    const length = rdwLength(bytes, at, options.rdw);
    if (length <= 0) throw headerError('Lunghezza di record (RDW)', bytes, at);
    const start = at + HEADER;
    if (start < bytes.length) records.push(span(at, start, start + length, bytes));
    at = start + length;
  }
  return { records, blocks: [] };
}

function splitVariableBlocks(bytes: Uint8Array, options: CobolOptions): RecordSplit {
  const records: RecordSpan[] = [];
  const blocks: number[] = [];
  for (let at = 0; at < bytes.length; ) {
    const blockLength = bdwLength(bytes, at, options.bdw);
    if (blockLength < HEADER) throw headerError('Lunghezza di blocco (BDW)', bytes, at);
    blocks.push(at);
    const blockStart = at + HEADER;
    const blockEnd = Math.min(blockStart + blockLength, bytes.length);
    for (let head = blockStart; head < blockEnd; ) {
      const length = rdwLength(bytes, head, options.rdw);
      if (length <= 0 || head + HEADER + length > blockEnd) throw headerError('Lunghezza di record (RDW)', bytes, head);
      const start = head + HEADER;
      records.push(span(head, start, start + length, bytes, blocks.length - 1));
      head = start + length;
    }
    at = blockStart + blockLength;
  }
  return { records, blocks };
}

function splitFixedBlocks(bytes: Uint8Array, copybook: Copybook, options: CobolOptions): RecordSplit {
  const size = options.recordLength ?? copybook.size;
  const { blockLength, recordsPerBlock } = options.bdw;
  const fixed = blockLength ?? (recordsPerBlock === null ? null : recordsPerBlock * size);
  const records: RecordSpan[] = [];
  const blocks: number[] = [];
  for (let at = 0; at < bytes.length; ) {
    const length = fixed ?? bdwLength(bytes, at, options.bdw);
    if (length < (fixed === null ? HEADER : 1)) throw headerError('Lunghezza di blocco (BDW)', bytes, at);
    const start = fixed === null ? at + HEADER : at;
    if (fixed === null) blocks.push(at);
    const end = Math.min(start + length, bytes.length);
    for (let record = start; record < end; record += size)
      records.push({ ...span(record, record, Math.min(record + size, end), bytes), block: fixed === null ? blocks.length - 1 : null });
    at = start + length;
  }
  return { records, blocks };
}

function splitByField(bytes: Uint8Array, copybook: Copybook, options: CobolOptions): RecordSpan[] {
  const field = findField(copybook, options.recordLengthField!);
  if (!field) throw new Error(`Il campo ${options.recordLengthField} di record_length_field non è nel copybook.`);
  const prefix = field.offset + field.totalSize;
  const records: RecordSpan[] = [];
  for (let at = 0; at + prefix <= bytes.length; ) {
    const value = decodeValue(field.type, bytes.subarray(at + field.offset, at + field.offset + field.size), options);
    const length = value !== null && /^\d+$/.test(value) ? Number(value) + options.rdw.adjustment : 0;
    if (length < 1) throw new Error(`Il campo ${field.name} del record alla posizione ${at} non contiene una lunghezza valida (${value ?? 'null'}).`);
    const end = at + Math.max(length, prefix);
    records.push(span(at, at, end, bytes));
    at = end;
  }
  return records;
}

/** Record senza intestazione, lunghi quanto serve ai loro OCCURS variabili. */
function splitCompact(bytes: Uint8Array, copybook: Copybook, options: CobolOptions): RecordSpan[] {
  const records: RecordSpan[] = [];
  for (let at = 0; at < bytes.length; ) {
    const length = compactLength(bytes, at, copybook, options);
    records.push(span(at, at, at + length, bytes));
    at += length;
  }
  return records;
}

function compactLength(bytes: Uint8Array, start: number, copybook: Copybook, options: CobolOptions): number {
  const counters = new Map<string, number>();
  const fieldsLength = (fields: Field[], from: number): number => {
    let at = from;
    for (const field of fields) {
      const length = fieldLength(field, at);
      if (!field.isRedefined) at += length;
    }
    return at - from;
  };
  const fieldLength = (field: Field, from: number): number => {
    if (field.occurs) {
      const count = occursCount(field, counters);
      if (field.kind === 'elementary') return field.size * count;
      let at = from;
      for (let i = 0; i < count; i += 1) at += fieldsLength(field.children, at);
      return at - from;
    }
    if (field.kind === 'group') return fieldsLength(field.children, from);
    if (field.isCounter) countOccurs(field.name, decodeValue(field.type, bytes.subarray(from, from + field.size), options), counters);
    return field.totalSize;
  };
  return fieldsLength(copybook.roots, start);
}

export function countOccurs(name: string, value: string | null, counters: Map<string, number>) {
  if (value !== null && /^-?\d+$/.test(value)) counters.set(name, Number(value));
}

/** Elementi presenti: se il contatore manca o è fuori dai limiti vale il massimo. */
export function occursCount({ occurs }: Field, counters: ReadonlyMap<string, number>): number {
  const { min, max, dependingOn } = occurs!;
  const count = dependingOn === null ? max : (counters.get(dependingOn) ?? max);
  return count >= min && count <= max ? count : max;
}

/** La lunghezza scritta nell'intestazione di un blocco, aggiornata senza cambiarne il formato. */
function growBlock(bytes: Uint8Array, at: number, delta: number, bigEndian: boolean) {
  const order = bigEndian ? [0, 1, 2, 3] : [3, 2, 1, 0];
  const raw = order.map((i) => bytes[at + i]!);
  const extended = raw[0]! >= 0x80;
  const value = extended ? (raw[0]! & 0x7f) * 2 ** 24 + raw[1]! * 65536 + raw[2]! * 256 + raw[3]! : raw[0]! * 256 + raw[1]!;
  const next = value + delta;
  if (!extended && next > 0x7fff) throw new Error('Il blocco è pieno: non c’è spazio per altri dati.');
  const written = extended ? [0x80 | (next >> 24), (next >> 16) & 0xff, (next >> 8) & 0xff, next & 0xff] : [next >> 8, next & 0xff, 0, 0];
  order.forEach((position, i) => (bytes[at + position] = written[i]!));
}

/** Riscrive i dati di un record, anche con un'altra lunghezza, e aggiorna le intestazioni di record e di blocco. */
export function replaceRecord(bytes: Uint8Array, { records, blocks }: RecordSplit, index: number, data: Uint8Array, options: CobolOptions): Uint8Array {
  const { head, start, end, block } = records[index]!;
  const result = new Uint8Array(bytes.length + data.length - (end - start));
  result.set(bytes.subarray(0, start));
  result.set(data, start);
  result.set(bytes.subarray(end), start + data.length);
  if (data.length === end - start) return result;
  if (start > head) {
    const { bigEndian, includesHeader, adjustment } = options.rdw;
    const length = data.length - adjustment + (includesHeader ? HEADER : 0);
    if (length > 0xffff) throw new Error('Il record diventa troppo lungo per la sua intestazione.');
    const from = head + (result[head] === 0 && result[head + 1] === 0 ? 2 : 0);
    result[from] = bigEndian ? length >> 8 : length & 0xff;
    result[from + 1] = bigEndian ? length & 0xff : length >> 8;
  }
  if (block !== null) growBlock(result, blocks[block]!, data.length - (end - start), options.bdw.bigEndian);
  return result;
}

/** Le intestazioni che precedono un record nuovo: quella del record e, nei formati a blocchi, quella di un blocco tutto suo. */
export function headersFor(length: number, { recordFormat, rdw, bdw }: CobolOptions): Uint8Array {
  const headers: number[] = [];
  const hasRecordHeader = recordFormat === 'V' || recordFormat === 'VB';
  if (recordFormat === 'VB' || (recordFormat === 'FB' && bdw.blockLength === null && bdw.recordsPerBlock === null)) {
    const block = length + (hasRecordHeader ? HEADER : 0) - bdw.adjustment;
    const raw = block > 0x7fff ? [0x80 | (block >> 24), (block >> 16) & 0xff, (block >> 8) & 0xff, block & 0xff] : [block >> 8, block & 0xff, 0, 0];
    headers.push(...(bdw.bigEndian ? raw : raw.reverse()));
  }
  if (hasRecordHeader) {
    const written = length - rdw.adjustment + (rdw.includesHeader ? HEADER : 0);
    if (written > 0xffff) throw new Error('Il record è troppo lungo per la sua intestazione.');
    headers.push(...(rdw.bigEndian ? [written >> 8, written & 0xff] : [written & 0xff, written >> 8]), 0, 0);
  }
  return Uint8Array.from(headers);
}

/** Toglie un record dal file; un blocco rimasto vuoto sparisce con la sua intestazione. */
export function removeRecord(bytes: Uint8Array, { records, blocks }: RecordSplit, index: number, options: CobolOptions): Uint8Array {
  const { head, end, block } = records[index]!;
  const alone = block !== null && !records.some((record, i) => i !== index && record.block === block);
  const from = alone ? blocks[block]! : head;
  const result = new Uint8Array(bytes.length - (end - from));
  result.set(bytes.subarray(0, from));
  result.set(bytes.subarray(end), from);
  if (block !== null && !alone) growBlock(result, blocks[block]!, head - end, options.bdw.bigEndian);
  return result;
}

/** Inserisce una copia del record subito dopo l'originale. */
export function duplicateRecord(bytes: Uint8Array, { records, blocks }: RecordSplit, index: number, options: CobolOptions): Uint8Array {
  const { head, end, block } = records[index]!;
  const result = new Uint8Array(bytes.length + (end - head));
  result.set(bytes.subarray(0, end));
  result.set(bytes.subarray(head), end);
  if (block !== null) growBlock(result, blocks[block]!, end - head, options.bdw.bigEndian);
  return result;
}

/** Formato di record e opzioni dedotti dai dati, per scrivere l'istruzione di lettura di un file appena caricato. */
export function guessRecordFormat(bytes: Uint8Array, copybook: Copybook | null): Record<string, string> {
  const fits = (split: () => RecordSplit) => {
    try {
      const { records, blocks } = split();
      const last = records[records.length - 1];
      // Le intestazioni devono portare esattamente alla fine del file e i record stare nel copybook.
      const exact = last !== undefined && last.end === bytes.length;
      return exact && records.length >= 1 && (!copybook || records.every(({ start, end }) => end - start <= copybook.size)) && (blocks.length > 0 || records.length > 0);
    } catch {
      return false;
    }
  };
  const base = { rdw: { bigEndian: true, includesHeader: false, adjustment: 0 } };
  const strictVariable = (rdw: CobolOptions['rdw']) => fits(() => exactVariable(bytes, { ...base, rdw } as CobolOptions));
  if (strictVariable({ bigEndian: true, includesHeader: true, adjustment: 0 }))
    return { record_format: 'V', is_rdw_big_endian: 'true', is_rdw_part_of_record_length: 'true' };
  if (strictVariable({ bigEndian: true, includesHeader: false, adjustment: 0 })) return { record_format: 'V', is_rdw_big_endian: 'true' };
  if (strictVariable({ bigEndian: false, includesHeader: false, adjustment: 0 })) return { record_format: 'V' };
  for (const adjustment of [-4, 0]) {
    const rdw = { bigEndian: true, includesHeader: false, adjustment };
    const bdw = { bigEndian: true, adjustment, blockLength: null, recordsPerBlock: null };
    if (fits(() => exactBlocks(bytes, { rdw, bdw } as CobolOptions)))
      return {
        record_format: 'VB', is_bdw_big_endian: 'true', is_rdw_big_endian: 'true',
        ...(adjustment === 0 ? {} : { bdw_adjustment: '-4', rdw_adjustment: '-4' }),
      };
  }
  return {};
}

/** Come `splitRecords`, ma l'ultimo record deve essere completo. */
function exactVariable(bytes: Uint8Array, options: CobolOptions): RecordSplit {
  const split = splitVariable(bytes, options);
  for (const { head, start, end } of split.records) if (end - start !== rdwLength(bytes, head, options.rdw)) throw new Error('incompleto');
  return split;
}

function exactBlocks(bytes: Uint8Array, options: CobolOptions): RecordSplit {
  const split = splitVariableBlocks(bytes, options);
  for (const at of split.blocks) if (at + HEADER + bdwLength(bytes, at, options.bdw) > bytes.length) throw new Error('incompleto');
  return split;
}
