import { duplicateRecord, encodeValue, getCodePage, removeRecord, toHex, type FieldReading } from '@spark-lab/sources';
import type { CobolSource } from './cobol-source';

/** Un record nell'elenco: i primi valori bastano per riconoscerlo. */
export interface RecordSummary {
  size: number;
  text: string;
}

/** Un campo del record aperto. */
export interface RecordField {
  id: string;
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

function locate({ file, reader }: CobolSource, index: number): { start: number; readings: FieldReading[]; record: Uint8Array } | null {
  const span = reader.split(file.bytes).records[index];
  if (!span) return null;
  const record = file.bytes.subarray(span.start, span.end);
  return { start: span.start, record, readings: reader.fields(record) };
}

function lockReason({ field, start }: FieldReading, record: Uint8Array, { options }: CobolSource): string | null {
  if (start + field.size > record.length) return 'Il record finisce prima di questo campo';
  if (field.isCounter && options.variableOccurs !== 'max_size') return 'È il numero di elementi: cambiarlo sposterebbe i campi che seguono';
  if (options.recordLengthField !== null && field.name.toUpperCase() === options.recordLengthField.split('.').pop()!.replaceAll('-', '_').toUpperCase())
    return 'È la lunghezza del record';
  return null;
}

export function describeRecord(source: CobolSource, index: number): RecordField[] {
  const found = locate(source, index);
  if (!found) return [];
  const { readings, record } = found;
  // Il livello 01 è lo stesso per tutti i campi: non aggiunge niente.
  const skip = source.copybook.flat || source.copybook.roots.length > 1 ? 0 : 1;
  return readings.map((reading, i) => {
    const { field, path, start, value } = reading;
    const repeated = /\(\d+\)$/.exec(path[path.length - 1] ?? '')?.[0];
    const own = field.occurs && repeated ? repeated : '';
    const type = field.type.kind === 'number' && field.type.usage !== 'DISPLAY' ? ` ${field.type.usage}` : '';
    const float = field.type.kind === 'float' ? (field.type.double ? 'COMP-2' : 'COMP-1') : '';
    return {
      id: String(i),
      name: field.name + own,
      path: (own ? path.slice(0, -1) : path).slice(skip).join('.'),
      picture: float || `${field.picture}${type}`,
      position: start + 1,
      hex: toHex(record.subarray(start, start + field.size)),
      value,
      locked: lockReason(reading, record, source),
    };
  });
}

/** I byte del file con il campo riscritto, oppure il motivo per cui il valore non entra. */
export function editField(source: CobolSource, index: number, fieldIndex: number, text: string): { ok: true; bytes: Uint8Array } | { ok: false; problem: string } {
  const found = locate(source, index);
  const reading = found?.readings[fieldIndex];
  if (!found || !reading) return { ok: false, problem: 'il campo non esiste più' };
  const encoded = encodeValue(reading.field.type, reading.field.size, text, source.options);
  if (!encoded.ok) return encoded;
  const bytes = Uint8Array.from(source.file.bytes);
  bytes.set(encoded.bytes, found.start + reading.start);
  return { ok: true, bytes };
}

/** I byte del file senza il record, o con il record ripetuto. */
export function editRecord({ file, reader, options }: CobolSource, index: number, action: 'remove' | 'duplicate'): Uint8Array {
  const change = action === 'remove' ? removeRecord : duplicateRecord;
  return change(file.bytes, reader.split(file.bytes), index, options);
}
