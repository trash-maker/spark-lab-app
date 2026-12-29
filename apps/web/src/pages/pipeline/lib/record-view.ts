import {
  appendRecord, applyVersion, decidingFields, duplicateRecord, editList, encodeValue, getCodePage, hasOtherData, removeRecord, segmentOptions, toHex,
  type ChoiceReading, type FieldReading, type ListAction, type ListReading, type RecordReading, type SegmentOptionsResult,
} from '@spark-lab/sources';
import type { CobolSource } from './cobol-source';

/** Un record nell'elenco: i primi valori bastano per riconoscerlo. */
export interface RecordSummary {
  size: number;
  text: string;
}

/** Un campo del record aperto. */
export interface RecordField {
  /** Posizione tra i campi del record: serve per modificarlo. */
  id: number;
  name: string;
  /** Gruppi che contengono il campo. */
  path: string;
  picture: string;
  /** Posizione del primo byte nel record, da 1. */
  position: number;
  hex: string;
  value: string | null;
  /** Perché il campo non si può modificare qui, se è così. */
  locked: string | null;
}

/** Una lista (OCCURS) del record aperto, come tabella: una riga per elemento. */
export interface RecordList {
  id: number;
  name: string;
  path: string;
  columns: string[];
  rows: RecordField[][];
  max: number;
  /** Il campo che conta gli elementi; null se sono sempre gli stessi. */
  counter: string | null;
  canAdd: boolean;
  canRemove: boolean;
}

/** Un blocco di alternative (REDEFINES) del record aperto. */
export interface RecordChoice {
  id: number;
  /** Primo e ultimo byte nel record, da 1. */
  position: [number, number];
  hex: string;
  versions: { name: string; ids: string[] }[];
  /** Il campo che decide quale versione vale; null se si leggono tutte. */
  decider: { name: string; value: string } | null;
  /** La versione che vale in questo record. */
  active: string | null;
  /** I campi che potrebbero decidere, se non ce n'è già uno. */
  candidates: string[];
  sections: RecordSection[];
}

/** Il record aperto, dall'alto in basso: campi singoli, liste e alternative si alternano. */
export type RecordSection = { kind: 'fields'; fields: RecordField[] } | { kind: 'list'; list: RecordList } | { kind: 'choice'; choice: RecordChoice };

export type SplitView = { ok: true; count: number; records: RecordSummary[] } | { ok: false; problem: string };

/** I primi `limit` record del file, o il motivo per cui non si riesce a dividerlo. */
export function listRecords({ file, reader }: CobolSource, limit: number): SplitView {
  try {
    const { records } = reader.split(file.bytes);
    return {
      ok: true,
      count: records.length,
      records: records.slice(0, limit).map(({ start, end }) => {
        const values = reader.fields(file.bytes.subarray(start, end)).flatMap(({ field, value }) => (field.filler || !value ? [] : [value]));
        return { size: end - start, text: values.slice(0, 3).join(' · ') };
      }),
    };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

export interface HexLine {
  offset: number;
  hex: string;
  text: string;
}

/** I primi byte del file, sedici per riga: aiutano a capire il formato quando i record non tornano. */
export function dumpBytes(bytes: Uint8Array, codePage = 'cp1140', limit = 512): HexLine[] {
  const { decode } = getCodePage(codePage);
  const shown = bytes.subarray(0, limit);
  return Array.from({ length: Math.ceil(shown.length / 16) }, (_, i) => {
    const line = shown.subarray(i * 16, i * 16 + 16);
    return {
      offset: i * 16,
      hex: toHex(line).replace(/..(?=.)/g, '$& '),
      // Sotto 0x40 ci sono solo caratteri di controllo.
      text: [...line].map((byte) => (byte < 0x40 ? '·' : decode(Uint8Array.of(byte)).replace(/\p{C}/u, '·'))).join(''),
    };
  });
}

function locate({ file, reader }: CobolSource, index: number): { start: number; readings: FieldReading[]; lists: ListReading[]; choices: ChoiceReading[]; record: Uint8Array } | null {
  const span = reader.split(file.bytes).records[index];
  if (!span) return null;
  const record = file.bytes.subarray(span.start, span.end);
  const { fields, lists, choices }: RecordReading = reader.inspect(record);
  return { start: span.start, record, readings: fields, lists, choices };
}

const COUNTER_NOTE = 'Si aggiorna da solo quando aggiungi o togli elementi';

function lockReason({ field, start }: FieldReading, record: Uint8Array, lists: ListReading[], { options }: CobolSource): string | null {
  if (start + field.size > record.length) return 'Il record finisce prima di questo campo';
  if (field.isCounter && lists.some((list) => list.counter?.start === start)) return COUNTER_NOTE;
  if (field.isCounter && options.variableOccurs !== 'max_size') return 'È il numero di elementi: cambiarlo sposterebbe i campi che seguono';
  if (options.recordLengthField !== null && field.name.toUpperCase() === options.recordLengthField.split('.').pop()!.replaceAll('-', '_').toUpperCase())
    return 'È la lunghezza del record';
  return null;
}

export function describeRecord(source: CobolSource, index: number): RecordSection[] {
  const found = locate(source, index);
  if (!found) return [];
  const { readings, lists, choices, record } = found;
  // Il livello 01 è lo stesso per tutti i campi: non aggiunge niente.
  const skip = source.copybook.flat || source.copybook.roots.length > 1 ? 0 : 1;
  const describe = (reading: FieldReading, i: number): RecordField => {
    const { field, path, start, value } = reading;
    const repeated = /\(\d+\)$/.exec(path[path.length - 1] ?? '')?.[0];
    const own = field.occurs && repeated ? repeated : '';
    const type = field.type.kind === 'number' && field.type.usage !== 'DISPLAY' ? ` ${field.type.usage}` : '';
    const float = field.type.kind === 'float' ? (field.type.double ? 'COMP-2' : 'COMP-1') : '';
    return {
      id: i,
      name: field.name + own,
      path: (own ? path.slice(0, -1) : path).slice(skip).join('.'),
      picture: float || `${field.picture}${type}`,
      position: start + 1,
      hex: toHex(record.subarray(start, start + field.size)),
      value,
      locked: lockReason(reading, record, lists, source),
    };
  };

  const described = readings.map(describe);
  const candidates = choices.some((choice) => choice.decider === null) ? decidersOf(source) : [];

  /** Le sezioni tra due campi: quelle del record, o quelle di un blocco di alternative. */
  const sectionsOf = (from: number, to: number, inside: number | null): RecordSection[] => {
    const sections: RecordSection[] = [];
    const addFields = (first: number, end: number) => {
      const fields = described.slice(first, end).filter((_, i) => readings[first + i]!.list === null);
      if (fields.length > 0) sections.push({ kind: 'fields', fields });
    };
    const parts = [
      ...lists.flatMap((list, id) => (list.choice === inside ? [{ kind: 'list' as const, id, list, at: list.after, start: list.start, end: list.after }] : [])),
      ...(inside === null ? choices.map((choice, id) => ({ kind: 'choice' as const, id, choice, at: choice.from, start: choice.start, end: choice.to })) : []),
    ].sort((a, b) => a.at - b.at || a.start - b.start);
    let shown = from;
    for (const part of parts) {
      addFields(shown, part.at);
      shown = Math.max(shown, part.end);
      if (part.kind === 'list') sections.push({ kind: 'list', list: describeList(part.list, part.id, readings, described, skip) });
      else sections.push({ kind: 'choice', choice: { ...describeChoice(part.choice, part.id, record, candidates), sections: sectionsOf(part.choice.from, part.choice.to, part.id) } });
    }
    addFields(shown, to);
    return sections;
  };
  return sectionsOf(0, readings.length, null);
}

/** I campi che lo script può indicare per scegliere tra le alternative. */
function decidersOf({ copybook, options }: CobolSource): string[] {
  // Cobrix accetta un solo segment_field, e un solo blocco di segmenti.
  if (options.copybook.segments.size > 0) return [];
  const names = decidingFields(copybook, options).map(({ name }) => name);
  const used = options.segmentField?.replaceAll('-', '_').toUpperCase();
  return used === undefined ? names : names.filter((name) => name.toUpperCase() === used);
}

function describeChoice({ start, size, versions, decider, active, isRoot }: ChoiceReading, id: number, record: Uint8Array, candidates: string[]): Omit<RecordChoice, 'sections'> {
  // Solo un gruppo può essere un segmento.
  const canDecide = decider === null && !isRoot && versions.every(({ field }) => field.kind === 'group' && !field.occurs && !field.filler);
  return {
    id,
    position: [start + 1, start + size],
    hex: toHex(record.subarray(start, start + size)),
    versions: versions.map(({ field, ids }) => ({ name: field.name, ids })),
    decider: decider && { name: decider.field.name, value: decider.value },
    active,
    candidates: canDecide ? candidates : [],
  };
}

function describeList({ field, path, elements, counter }: ListReading, id: number, readings: FieldReading[], described: RecordField[], skip: number): RecordList {
  const rows: RecordField[][] = elements.map(() => []);
  const columns: string[] = [];
  readings.forEach(({ list, path: fieldPath, field: { name } }, i) => {
    if (list?.id !== id) return;
    rows[list.element]!.push(described[i]!);
    // I gruppi dentro l'elemento restano nel nome della colonna.
    if (list.element === 0) columns.push(field.kind === 'elementary' ? name : [...fieldPath.slice(path.length + 1), name].join('.'));
  });
  const { min, max, dependingOn } = field.occurs!;
  return {
    id,
    name: field.name,
    path: path.slice(skip).join('.'),
    columns,
    rows,
    max,
    counter: dependingOn === null ? null : (counter?.field.name ?? dependingOn),
    canAdd: dependingOn !== null && elements.length < max,
    canRemove: dependingOn !== null && elements.length > min,
  };
}

/** I byte del file con un record vuoto in più, in fondo, oppure il motivo per cui non si può. */
export const addRecord = (source: CobolSource) => appendRecord(source.file.bytes, source);

/** I byte del file con la lista modificata, oppure il motivo per cui non si può. */
export function editRecordList(source: CobolSource, index: number, list: number, action: ListAction) {
  return editList(source.file.bytes, source, index, list, action);
}

type Edited = { ok: true; bytes: Uint8Array; switched: VersionSwitch | null } | { ok: false; problem: string };

/** Una versione appena scelta che trova nei suoi byte i dati di un'altra. */
export interface VersionSwitch {
  choice: number;
  /** La versione di prima; null se non ne valeva nessuna. */
  from: string | null;
  to: string;
  hex: string;
}

/** Dopo una scelta: segnala i dati rimasti da prima, o fa partire la versione dai suoi valori iniziali se non ce n'erano. */
function settle(source: CobolSource, index: number, bytes: Uint8Array): Edited {
  const old = locate(source, index)!;
  const next = locate({ ...source, file: { ...source.file, bytes } }, index);
  const choice = next?.choices.findIndex((other, i) => other.active !== null && other.active !== old.choices[i]?.active) ?? -1;
  const to = next?.choices[choice];
  if (!next || !to?.active) return { ok: true, bytes, switched: null };
  const before = old.choices[choice]!;
  if (hasOtherData(old.record, before, source))
    return { ok: true, bytes, switched: { choice, from: before.active, to: to.active, hex: toHex(next.record.subarray(to.start, to.start + to.size)) } };
  const cleared = applyVersion(bytes, source, index, choice, to.active, 'clear');
  return { ok: true, bytes: cleared.ok ? cleared.bytes : bytes, switched: null };
}

/** I byte del file con il campo riscritto, oppure il motivo per cui il valore non entra. */
export function editField(source: CobolSource, index: number, fieldIndex: number, text: string): Edited {
  const found = locate(source, index);
  const reading = found?.readings[fieldIndex];
  if (!found || !reading) return { ok: false, problem: 'il campo non esiste più' };
  const encoded = encodeValue(reading.field.type, reading.field.size, text, source.options);
  if (!encoded.ok) return encoded;
  const bytes = Uint8Array.from(source.file.bytes);
  bytes.set(encoded.bytes, found.start + reading.start);
  return found.choices.some(({ decider }) => decider?.field === reading.field) ? settle(source, index, bytes) : { ok: true, bytes, switched: null };
}

/** I byte del file con un'altra versione scelta per il record. */
export function chooseVersion(source: CobolSource, index: number, choice: number, name: string): Edited {
  const result = applyVersion(source.file.bytes, source, index, choice, name, 'choose');
  return result.ok ? settle(source, index, result.bytes) : result;
}

/** I byte del file con i campi della versione riportati ai valori iniziali. */
export const clearVersion = (source: CobolSource, index: number, choice: number, name: string) => applyVersion(source.file.bytes, source, index, choice, name, 'clear');

/** Le opzioni da aggiungere alla lettura perché il campo scelga tra le versioni, nell'ordine in cui compaiono. */
export function decideOptions(source: CobolSource, versions: { name: string; values: string }[], fieldName: string): SegmentOptionsResult {
  const decider = decidingFields(source.copybook, source.options).find(({ name }) => name === fieldName);
  if (!decider) return { ok: false, problem: `Il campo ${fieldName} non può decidere.` };
  const result = segmentOptions(fieldName, decider.field, versions, source.options);
  if (!result.ok || source.options.segmentField === null) return result;
  const { segment_field: _, ...maps } = result.options;
  return { ok: true, options: maps };
}

/** I byte del file senza il record, o con il record ripetuto. */
export function editRecord({ file, reader, options }: CobolSource, index: number, action: 'remove' | 'duplicate'): Uint8Array {
  const change = action === 'remove' ? removeRecord : duplicateRecord;
  return change(file.bytes, reader.split(file.bytes), index, options);
}
