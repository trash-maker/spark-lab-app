import type { SchemaElement } from 'hyparquet';
import { doubleText, floatText, type ColumnType } from '../columns';

const DAY_MS = 86_400_000;
const MICROS = 1_000_000n;

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

const floorDiv = (value: bigint, by: bigint) => (value - (((value % by) + by) % by)) / by;

/** Un valore com'è scritto nel file, senza interpretazioni. */
export type Raw = number | bigint | boolean | Uint8Array;

export function decodeLeaf(raw: Raw, type: ColumnType, element: SchemaElement): string {
  switch (type.kind) {
    case 'decimal':
      return decimalText(unscaled(raw, element), type.scale);
    case 'string':
      return utf8.decode(raw as Uint8Array);
    case 'binary':
      return Array.from(raw as Uint8Array, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    case 'float':
      return floatText(raw as number);
    case 'double':
      return doubleText(raw as number);
    case 'date':
      return dateText(raw as number);
    case 'timestamp':
    case 'timestamp_ntz':
      return timestampText(toMicros(raw as bigint, element));
    case 'bigint':
      // Un intero a 32 bit senza segno è scritto nei 32 bit con segno.
      return String(element.type === 'INT32' ? (raw as number) >>> 0 : raw);
    default:
      return String(raw);
  }
}

function unscaled(raw: Raw, { type, converted_type, logical_type }: SchemaElement): bigint {
  if (raw instanceof Uint8Array) {
    let value = 0n;
    for (const byte of raw) value = (value << 8n) | BigInt(byte);
    return BigInt.asIntN(raw.length * 8, value);
  }
  const isDecimal = converted_type === 'DECIMAL' || logical_type?.type === 'DECIMAL';
  return type === 'INT64' && !isDecimal ? BigInt.asUintN(64, BigInt(raw)) : BigInt(raw);
}

function decimalText(value: bigint, scale: number): string {
  if (scale === 0) return String(value);
  const digits = String(value < 0n ? -value : value).padStart(scale + 1, '0');
  return `${value < 0n ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

function toMicros(raw: bigint, { type, converted_type, logical_type }: SchemaElement): bigint {
  // INT96 arriva già come nanosecondi dal 1970.
  if (type === 'INT96') return floorDiv(raw, 1000n);
  const isMillis = converted_type === 'TIMESTAMP_MILLIS' || (logical_type?.type === 'TIMESTAMP' && logical_type.unit === 'MILLIS');
  return isMillis ? raw * 1000n : raw;
}

const dateText = (days: number) => new Date(days * DAY_MS).toISOString().split('T')[0]!.replace(/^\+0*/, '');

function timestampText(micros: bigint): string {
  const seconds = floorDiv(micros, MICROS);
  const [date, time] = new Date(Number(seconds) * 1000).toISOString().split('T') as [string, string];
  const fraction = String(micros - seconds * MICROS).padStart(6, '0').replace(/0+$/, '');
  return `${date.replace(/^\+0*/, '')} ${time.slice(0, 8)}${fraction && `.${fraction}`}`;
}

/** Il contrario di `decodeLeaf`, per lo schema prodotto da `schemaFor`. */
export function encodeLeaf(text: string, type: ColumnType): Raw | string {
  switch (type.kind) {
    case 'string':
      return text;
    case 'boolean':
      return text === 'true';
    case 'bigint':
      return BigInt(text);
    case 'decimal':
      return BigInt(text.replace('.', ''));
    case 'date':
      return Date.parse(`${isoYear(text)}T00:00:00Z`) / DAY_MS;
    case 'timestamp':
    case 'timestamp_ntz': {
      const [date, time = ''] = text.split(' ') as [string, string];
      const [clock, fraction = ''] = time.split('.') as [string, string?];
      return BigInt(Date.parse(`${isoYear(date)}T${clock}Z`)) * 1000n + BigInt(fraction.padEnd(6, '0'));
    }
    case 'binary':
      return Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
    default:
      return Number(text);
  }
}

/** Gli anni oltre il 9999 nella forma che Date sa leggere. */
const isoYear = (date: string) => date.replace(/^\d{5,6}(?=-)/, (year) => `+${year.padStart(6, '0')}`);
