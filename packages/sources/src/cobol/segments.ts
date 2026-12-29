import { findField, type Copybook, type ElementaryField, type Field } from './copybook';
import { blankElement, join, minimums, spaces } from './lists';
import type { CobolOptions } from './options';
import type { ChoiceReading, CobolReader, FieldReading } from './read';
import { replaceRecord } from './records';
import { decodeValue, encodeValue, type EncodeResult } from './values';

interface Source {
  copybook: Copybook;
  options: CobolOptions;
  reader: CobolReader;
}

export type SegmentOptionsResult = { ok: true; options: Record<string, string> } | { ok: false; problem: string };

/**
 * Le opzioni di Cobrix che leggono ogni versione solo quando il campo che decide ha uno dei suoi valori,
 * scritti separati da virgola. I valori si salvano come li rilegge Cobrix: in un campo numerico 01 diventa 1.
 */
export function segmentOptions(fieldName: string, field: ElementaryField, versions: readonly { name: string; values: string }[], options: CobolOptions): SegmentOptionsResult {
  const failed = (problem: string): SegmentOptionsResult => ({ ok: false, problem });
  const taken = new Map<string, string>();
  const result: Record<string, string> = { segment_field: fieldName };
  for (const [i, { name, values }] of versions.entries()) {
    const ids: string[] = [];
    for (const value of values.split(',').map((text) => text.trim()).filter((text) => text !== '')) {
      const encoded = encodeValue(field.type, field.size, value, options);
      if (!encoded.ok) return failed(`${name}: «${value}» non va bene per ${field.name}, ${encoded.problem}.`);
      const id = decodeValue(field.type, encoded.bytes, options)?.trim() ?? '';
      if (id === '' || id.includes('=>')) return failed(`${name}: «${value}» non si può usare per scegliere una versione.`);
      const other = taken.get(id);
      if (other !== undefined && other !== name) return failed(`Il valore ${id} di ${field.name} è già usato da ${other}.`);
      if (other === undefined) ids.push(id);
      taken.set(id, name);
    }
    if (ids.length === 0) return failed(`Scrivi con quale valore di ${field.name} vale ${name}.`);
    result[`redefine-segment-id-map:${i}`] = `${name} => ${ids.join(',')}`;
  }
  return { ok: true, options: result };
}

/** I campi che possono decidere quale versione vale: interi e testi che non si ripetono e stanno sempre allo stesso posto. */
export function decidingFields(copybook: Copybook, options: CobolOptions): { name: string; field: ElementaryField }[] {
  const found: { name: string; field: ElementaryField }[] = [];
  const isCompact = options.variableOccurs !== 'max_size';
  const isVariable = (field: Field): boolean => Boolean(field.occurs?.dependingOn) || (field.kind === 'group' && field.children.some(isVariable));
  let moves = false;
  const visit = (fields: Field[], path: string[]) => {
    for (const field of fields) {
      if (moves) return;
      // I byte di una ridefinizione cambiano significato, quelli di una lista si ripetono.
      if (field.redefines !== null || field.isRedefined) continue;
      if (field.occurs) moves = isCompact && isVariable(field);
      else if (field.kind === 'group') visit(field.children, [...path, field.name]);
      else if (!field.filler && !field.isCounter && canDecide(field)) {
        const name = [field.name, [...path, field.name].join('.')].find((text) => findField(copybook, text) === field);
        if (name !== undefined) found.push({ name, field });
      }
    }
  };
  visit(copybook.roots, []);
  return found;
}

const canDecide = ({ type }: ElementaryField) => (type.kind === 'text' ? type.encoding !== 'raw' : type.kind === 'number' && type.scale === 0 && type.scaleFactor === 0);

/** I byte del blocco quando vale quella versione e non ci sono dati. */
function blankVersion(field: Field, size: number, { copybook, options }: Source): Uint8Array {
  const count = field.occurs?.max ?? 1;
  const bytes = join(Array.from({ length: count }, () => blankElement(field, options, minimums(copybook.roots))));
  return join([bytes, spaces(size - bytes.length)]);
}

/** Vero se nel blocco c'è scritto qualcosa: né spazi, né i valori iniziali di una delle versioni. */
export function hasOtherData(record: Uint8Array, { start, size, versions }: ChoiceReading, source: Source): boolean {
  const written = record.subarray(start, start + size);
  if (written.every((byte) => byte === 0x40) || written.every((byte) => byte === 0)) return false;
  return !versions.some(({ field }) => {
    const blank = blankVersion(field, size, source);
    return written.every((byte, i) => byte === blank[i]);
  });
}

/**
 * I byte del file con una versione azzerata (`clear`), o scelta scrivendo il suo valore nel campo che decide
 * (`choose`): i dati già scritti restano, e se il blocco è vuoto la versione parte dai suoi valori iniziali.
 */
export function applyVersion(bytes: Uint8Array, source: Source, index: number, choiceId: number, name: string, action: 'choose' | 'clear'): EncodeResult {
  const failed = (problem: string): EncodeResult => ({ ok: false, problem });
  const { options, reader } = source;
  const split = reader.split(bytes);
  const span = split.records[index];
  const record = span && bytes.slice(span.start, span.end);
  const before = record && reader.inspect(record);
  const choice = before?.choices[choiceId];
  const version = choice?.versions.find(({ field }) => field.name === name);
  if (!record || !choice || !version) return failed('Il record è cambiato: riprova.');
  const { start, size, decider } = choice;
  if (start >= record.length) return failed(`Il record finisce prima di ${name}.`);

  const next = record.slice();
  if (action === 'choose') {
    const id = version.ids[0];
    if (!decider || id === undefined) return failed(`Nessun campo decide quando vale ${name}.`);
    const encoded = encodeValue(decider.field.type, decider.field.size, id, options);
    if (!encoded.ok) return failed(`${decider.field.name}: ${encoded.problem}.`);
    if (decider.field.offset + decider.field.size > record.length) return failed(`Il record finisce prima di ${decider.field.name}.`);
    next.set(encoded.bytes, decider.field.offset);
  }
  if (action === 'clear' || !hasOtherData(record, choice, source)) next.set(blankVersion(version.field, size, source).subarray(0, record.length - start), start);

  const result = replaceRecord(bytes, split, index, next, options);
  // Un contatore dentro la versione, o un valore letto in altro modo, sposterebbe il resto: meglio accorgersene qui.
  const after = reader.inspect(next);
  const outside = (readings: FieldReading[]) => readings.filter((reading) => (reading.start < start || reading.start >= start + size) && reading.start !== decider?.field.offset);
  const kept = outside(after.fields);
  const old = outside(before.fields);
  const isSame = old.length === kept.length && old.every((reading, i) => reading.field === kept[i]!.field && reading.value === kept[i]!.value);
  const resplit = reader.split(result).records;
  const isAligned = resplit.length === split.records.length && resplit.every(({ start: from, end }, i) => from === split.records[i]!.start && end === split.records[i]!.end);
  if (!isSame || !isAligned || (action === 'choose' && after.choices[choiceId]?.active !== name)) return failed(`Non si può: cambierebbe anche il resto del record, non solo ${name}.`);
  return { ok: true, bytes: result };
}
