import { findField, type Copybook, type ElementaryField, type Field } from './copybook';
import type { CobolOptions } from './options';
import type { CobolReader, FieldReading, ListReading } from './read';
import { headersFor, replaceRecord } from './records';
import { encodeValue, type EncodeResult } from './values';

/** Cosa fare con gli elementi di una lista (OCCURS). */
export type ListAction = { kind: 'add' } | { kind: 'remove' | 'duplicate' | 'clear' | 'up' | 'down'; element: number };

const SPACE = 0x40;

class ListError extends Error {}

export const join = (parts: Uint8Array[]): Uint8Array => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
};

export const spaces = (length: number) => new Uint8Array(Math.max(length, 0)).fill(SPACE);

function encode(field: ElementaryField, text: string, options: CobolOptions): Uint8Array {
  const encoded = encodeValue(field.type, field.size, text, options);
  if (!encoded.ok) throw new ListError(`${field.name}: ${encoded.problem}.`);
  return encoded.bytes;
}

/** I byte di un record senza dati: numeri a zero, testi vuoti e liste con il minimo di elementi. */
export function blankRecord({ roots }: Copybook, options: CobolOptions): Uint8Array {
  return join(blankFields(roots, options, minimums(roots)));
}

/** Aggiunge in fondo al file un record senza dati. */
export function appendRecord(bytes: Uint8Array, { copybook, options, reader }: { copybook: Copybook; options: CobolOptions; reader: CobolReader }): EncodeResult {
  try {
    const before = reader.split(bytes).records;
    let data = blankRecord(copybook, options);
    const hasHeader = options.recordFormat === 'V' || options.recordFormat === 'VB';
    const isCompact = options.variableOccurs === 'shift_record' && copybook.hasCounters && options.recordFormat === 'F';
    if (!hasHeader && options.recordLengthField === null && !isCompact) {
      const length = options.recordLength ?? copybook.size;
      data = join([data.slice(0, length), spaces(length - data.length)]);
    }
    const lengthField = options.recordLengthField === null ? null : findField(copybook, options.recordLengthField);
    if (lengthField) data.set(encode(lengthField, String(data.length - options.rdw.adjustment), options), lengthField.offset);
    const result = join([bytes, headersFor(data.length, options), data]);
    const after = reader.split(result).records;
    // Se l'ultimo record era incompleto, quello nuovo ne completerebbe i byte.
    const last = after[after.length - 1];
    if (after.length !== before.length + 1 || !last || last.end - last.start !== data.length) throw new ListError('Non si può aggiungere un record: l’ultimo del file è incompleto.');
    return { ok: true, bytes: result };
  } catch (error) {
    if (error instanceof Error) return { ok: false, problem: error.message };
    throw error;
  }
}

const nameKey = (name: string) => name.toUpperCase();

/** Per ogni contatore, il minimo di elementi che le sue liste accettano. */
export function minimums(fields: Field[], found = new Map<string, number>()): Map<string, number> {
  for (const field of fields) {
    if (field.occurs?.dependingOn) {
      const key = nameKey(field.occurs.dependingOn);
      found.set(key, Math.max(found.get(key) ?? 0, field.occurs.min));
    }
    if (field.kind === 'group') minimums(field.children, found);
  }
  return found;
}

function blankFields(fields: Field[], options: CobolOptions, counts: ReadonlyMap<string, number>): Uint8Array[] {
  const compact = options.variableOccurs !== 'max_size';
  return fields
    .filter((field) => field.redefines === null)
    .map((field) => {
      const count = field.occurs ? (compact && field.occurs.dependingOn ? (counts.get(nameKey(field.occurs.dependingOn)) ?? field.occurs.min) : field.occurs.max) : 1;
      const bytes = join(Array.from({ length: count }, () => blankElement(field, options, counts)));
      // Una ridefinizione più lunga occupa comunque il suo posto.
      return field.isRedefined ? join([bytes, spaces(field.totalSize - bytes.length)]) : bytes;
    });
}

export function blankElement(field: Field, options: CobolOptions, counts: ReadonlyMap<string, number>): Uint8Array {
  if (field.kind === 'group') return join(blankFields(field.children, options, counts));
  if (field.type.kind === 'text') return field.type.encoding === 'raw' ? new Uint8Array(field.size) : encode(field, '', options);
  return encode(field, field.isCounter ? String(counts.get(nameKey(field.name)) ?? 0) : '0', options);
}

/** Gli elementi dopo la modifica. */
function changeElements(elements: Uint8Array[], action: ListAction, { field }: ListReading, blank: () => Uint8Array): Uint8Array[] {
  const { min, max, dependingOn } = field.occurs!;
  const next = [...elements];
  if (action.kind === 'add' || action.kind === 'duplicate') {
    if (dependingOn === null) throw new ListError(`${field.name} ha sempre ${max} elementi.`);
    if (next.length >= max) throw new ListError(`${field.name} ha già il massimo di ${max} elementi.`);
    if (action.kind === 'add') next.push(blank());
    else next.splice(action.element, 0, next[action.element]!);
    return next;
  }
  const { element } = action;
  if (action.kind === 'clear') next[element] = blank();
  else if (action.kind === 'remove') {
    if (dependingOn === null) throw new ListError(`${field.name} ha sempre ${max} elementi.`);
    if (next.length <= min) throw new ListError(`${field.name} deve avere almeno ${min} ${min === 1 ? 'elemento' : 'elementi'}.`);
    next.splice(element, 1);
  } else {
    const other = element + (action.kind === 'up' ? -1 : 1);
    if (next[other]) [next[element], next[other]] = [next[other]!, next[element]!];
  }
  return next;
}

/**
 * I byte del file con una lista modificata. Il contatore, la lunghezza del record e quella del blocco
 * si aggiornano; il record riscritto viene riletto, e se la modifica tocca altri campi si rinuncia.
 */
export function editList(
  bytes: Uint8Array,
  source: { copybook: Copybook; options: CobolOptions; reader: CobolReader },
  index: number,
  listId: number,
  action: ListAction,
): EncodeResult {
  try {
    return { ok: true, bytes: applyEdit(bytes, source, index, listId, action) };
  } catch (error) {
    if (error instanceof Error) return { ok: false, problem: error.message };
    throw error;
  }
}

function applyEdit(
  bytes: Uint8Array,
  { copybook, options, reader }: { copybook: Copybook; options: CobolOptions; reader: CobolReader },
  index: number,
  listId: number,
  action: ListAction,
): Uint8Array {
  const split = reader.split(bytes);
  const span = split.records[index];
  if (!span) throw new ListError('Il record non esiste più.');
  const record = bytes.subarray(span.start, span.end);
  const before = reader.inspect(record);
  const list = before.lists[listId];
  if (!list) throw new ListError('La lista non esiste più.');
  const { field, start, elements, counter } = list;
  const compact = options.variableOccurs !== 'max_size';

  const dataEnd = elements[elements.length - 1]?.end ?? start;
  if (dataEnd > record.length) throw new ListError(`Il record finisce prima della fine di ${field.name}.`);
  const blank = () => blankElement(field, options, minimums(copybook.roots));
  const changed = changeElements(
    elements.map((element) => record.slice(element.start, element.end)),
    action,
    list,
    blank,
  );
  const content = join(changed);

  // Con lo spazio massimo riservato, i posti liberi seguono gli elementi e il resto del record non si muove.
  const regionEnd = compact ? dataEnd : Math.min(start + field.size * field.occurs!.max, record.length);
  const free = record.slice(dataEnd, regionEnd);
  const grown = content.length - (dataEnd - start);
  const rest = compact ? new Uint8Array(0) : grown >= 0 ? free.slice(grown) : free.length === 0 && regionEnd === record.length ? free : join([spaces(-grown), free]);
  let next = join([record.slice(0, start), content, rest, record.slice(regionEnd)]);

  const hasOwnLength = options.recordFormat === 'V' || options.recordFormat === 'VB' || options.recordLengthField !== null;
  const followsLists = options.recordFormat === 'F' && options.variableOccurs === 'shift_record' && copybook.hasCounters;
  if (!hasOwnLength && !followsLists && next.length !== record.length) {
    // La lunghezza non può cambiare: in coda c'è del riempimento, che si accorcia o si allunga.
    const used = Math.max(0, ...before.fields.map((reading) => reading.start + reading.field.size));
    if (used + grown > record.length) throw new ListError(`Nel record da ${record.length} byte non c’è spazio per un altro elemento.`);
    next = join([next.slice(0, record.length), spaces(record.length - next.length)]);
  }

  if (changed.length !== elements.length) {
    if (!counter) throw new ListError(`In questo record manca il contatore di ${field.name}.`);
    next.set(encode(counter.field, String(changed.length), options), counter.start);
  }
  const lengthField = options.recordLengthField === null ? null : findField(copybook, options.recordLengthField);
  if (lengthField && next.length !== record.length) next.set(encode(lengthField, String(next.length - options.rdw.adjustment), options), lengthField.offset);

  const result = replaceRecord(bytes, split, index, next, options);

  // Contatori condivisi e ridefinizioni possono far scivolare altri campi: meglio accorgersene qui.
  const after = reader.inspect(next);
  const written = after.lists[listId];
  const isOwn = (reading: FieldReading) => reading.start === counter?.start || reading.field === lengthField;
  const others = (readings: FieldReading[], end: number) => readings.filter((reading) => !isOwn(reading) && (reading.start < start || reading.start >= end));
  const old = others(before.fields, dataEnd);
  const kept = others(after.fields, start + content.length);
  const moved = old.find((reading, i) => kept[i]?.value !== reading.value || kept[i]?.field !== reading.field);
  const resplit = reader.split(result).records;
  const isSame =
    old.length === kept.length &&
    written?.elements.length === changed.length &&
    resplit.length === split.records.length &&
    resplit[index]!.end - resplit[index]!.start === next.length;
  if (moved || !isSame) throw new ListError(`Non si può: cambierebbe anche ${moved?.field.name ?? 'il resto del record'}, che condivide spazio o contatore con ${field.name}.`);
  return result;
}
