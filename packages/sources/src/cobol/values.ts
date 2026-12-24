import type { FieldType, NumberType } from './copybook';
import { getCodePage } from './code-pages';
import type { CobolOptions } from './options';

/** Valore di un campo, come testo; null se i byte non sono validi. Le regole sono quelle dei decoder di Cobrix. */
export function decodeValue(type: FieldType, bytes: Uint8Array, options: CobolOptions): string | null {
  if (type.kind === 'float') return decodeFloat(type.double, bytes, options.float);
  // Con display_pic_always_string Cobrix legge come testo tutti gli interi, anche quelli COMP.
  if (type.kind === 'number') return type.usage === 'DISPLAY' || (options.displayAsText && isInteger(type)) ? decodeDisplay(type, bytes, options) : decodeCompact(type, bytes, options);
  if (type.encoding === 'raw') return toHex(bytes);
  // Nei PIC N (utf16) keep_all conserva comunque i null.
  if (options.zerosAreNull && (options.trimming !== 'keep_all' || type.encoding === 'utf16') && bytes.every((byte) => byte === 0)) return null;
  const text = type.encoding === 'utf16' ? decodeUtf16(bytes) : getCodePage(options.codePage).decode(bytes);
  return trim(text, options.trimming);
}

const reversed = (bytes: Uint8Array): Uint8Array => Uint8Array.from(bytes).reverse();

function decodeUtf16(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) text += String.fromCharCode(bytes[i]! * 256 + bytes[i + 1]!);
  return text;
}

function trim(text: string, trimming: CobolOptions['trimming']): string {
  let start = 0;
  let end = text.length;
  if (trimming === 'both' || trimming === 'left') while (start < end && text.charCodeAt(start) <= 32) start += 1;
  if (trimming === 'both' || trimming === 'right') while (end > start && text.charCodeAt(end - 1) <= 32) end -= 1;
  return text.slice(start, end);
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();

/** Un intero come lo vede Spark: le colonne int e bigint hanno 32 e 64 bit. */
export const integerBits = (digits: number): 32 | 64 | null => (digits <= 9 ? 32 : digits <= 18 ? 64 : null);

/** Riscrive un numero senza segno + e senza zeri iniziali; null se non è un numero. */
function decimalText(text: string): string | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (!match[2] && !match[3])) return null;
  const integers = (match[2] ?? '').replace(/^0+(?=\d)/, '') || '0';
  const decimals = match[3] ? `.${match[3]}` : '';
  const zero = /^[0.]*$/.test(integers + decimals);
  return `${match[1] === '-' && !zero ? '-' : ''}${integers}${decimals}`;
}

/** Mette la virgola sottintesa. Il testo può iniziare con il segno. */
function placePoint(digits: string, { scale, scaleFactor }: NumberType): string {
  if (scaleFactor > 0) return digits + '0'.repeat(scaleFactor);
  const negative = digits.startsWith('-');
  if (scaleFactor < 0) return `${negative ? '-' : ''}0.${'0'.repeat(-scaleFactor)}${digits.replace(/^[+-]/, '')}`;
  if (scale === 0) return digits;
  const split = digits.length - scale;
  if (negative) return digits.length - 1 > scale ? `${digits.slice(0, split)}.${digits.slice(split)}` : `-0.${'0'.repeat(scale - digits.length + 1)}${digits.slice(1)}`;
  return digits.length > scale ? `${digits.slice(0, split)}.${digits.slice(split)}` : `0.${'0'.repeat(scale - digits.length)}${digits}`;
}

const isInteger = (type: NumberType) => type.scale === 0 && type.scaleFactor === 0;

function decodeDisplay(type: NumberType, bytes: Uint8Array, options: CobolOptions): string | null {
  if (options.zerosAreNull && bytes.every((byte) => byte === 0x00 || byte === 0x20 || byte === 0x40)) return null;
  const relaxed = !options.strictOverpunch;
  const overpunch = type.signed || relaxed;
  let digits = '';
  let sign = '';
  for (const byte of bytes) {
    const digit = String(byte & 0x0f);
    const isDigit = (byte & 0x0f) <= 9;
    const zone = byte >> 4;
    if (zone === 0xf && isDigit) digits += digit;
    else if (byte === 0x4b || byte === 0x6b) digits += '.';
    else if (byte === 0x40 || byte === 0x00) continue;
    // Dopo il segno sono ammesse solo cifre.
    else if (sign !== '' && !relaxed) return null;
    else if (overpunch && zone === 0xc && isDigit) [digits, sign] = [digits + digit, '+'];
    else if (overpunch && zone === 0xd && isDigit) [digits, sign] = [digits + digit, '-'];
    else if (byte === 0x60) sign = '-';
    else if (byte === 0x4e) sign = '+';
    else return null;
  }
  if (sign === '-' && !type.signed) return null;
  const text = sign + digits;
  if (isInteger(type)) {
    if (options.displayAsText) return text;
    if (integerBits(type.digits) !== null && !options.exactIntegers && !/^[+-]?\d+$/.test(text)) return null;
    return decimalText(text);
  }
  return decimalText(type.explicitPoint ? text : placePoint(text, type));
}

function decodeCompact(type: NumberType, bytes: Uint8Array, options: CobolOptions): string | null {
  if (type.usage === 'COMP-3' || type.usage === 'COMP-3U') return decodePacked(type, bytes, options);
  let value = 0n;
  for (const byte of type.usage === 'COMP-9' ? reversed(bytes) : bytes) value = (value << 8n) | BigInt(byte);
  const bits = bytes.length * 8;
  if (type.signed) value = BigInt.asIntN(bits, value);
  if (!isInteger(type)) return decimalText(placePoint(value.toString(), type));
  // Un intero senza segno che supera la colonna diventa null; con 9 e 18 cifre la colonna è più larga.
  const tooWide = !type.signed && (bits === 32 || bits === 64) && type.digits !== 9 && type.digits !== 18 && !options.exactIntegers;
  return tooWide && value >> BigInt(bits - 1) !== 0n ? null : value.toString();
}

function decodePacked(type: NumberType, bytes: Uint8Array, options: CobolOptions): string | null {
  const nibbles = Array.from(bytes, (byte) => [byte >> 4, byte & 0x0f]).flat();
  let sign = '';
  if (type.usage === 'COMP-3') {
    const last = nibbles.pop();
    if (last !== 0xc && last !== 0xd && last !== 0xf) return null;
    if (last === 0xd) sign = '-';
  }
  if (nibbles.some((nibble) => nibble > 9)) return null;
  const digits = nibbles.join('');
  if (!isInteger(type)) {
    if (type.scaleFactor < 0) return decimalText(`${sign}0.${'0'.repeat(-type.scaleFactor)}${padPacked(digits, type.scale)}`);
    return decimalText(placePoint(sign + digits, type));
  }
  const bits = integerBits(type.digits);
  const value = BigInt(sign + digits);
  return (bits === null || options.exactIntegers ? value : BigInt.asIntN(bits, value)).toString();
}

/** Con `VP(n)9(m)` Cobrix aggiunge uno zero quando le cifre decimali occupano tutto il campo. */
function padPacked(digits: string, scale: number): string {
  const missing = Math.max(scale - 1, 0) - digits.length;
  return missing >= 0 && scale > 0 ? '0'.repeat(missing + 1) + digits : digits;
}

function decodeFloat(double: boolean, bytes: Uint8Array, format: CobolOptions['float']): string {
  const ordered = format.endsWith('little_endian') ? reversed(bytes) : bytes;
  const view = new DataView(ordered.buffer, ordered.byteOffset, ordered.byteLength);
  if (format.startsWith('ieee754')) return String(double ? view.getFloat64(0) : view.getFloat32(0));
  // Virgola mobile IBM: segno, esponente in base 16, mantissa.
  const bits = double ? view.getBigUint64(0) : BigInt(view.getUint32(0)) << 32n;
  const mantissa = bits & 0x00ff_ffff_ffff_ffffn;
  if (mantissa === 0n) return '0';
  const value = Number(mantissa) * 2 ** (4 * (Number((bits >> 56n) & 0x7fn) - 64) - 56);
  const signed = bits >> 63n === 1n ? -value : value;
  return String(double ? signed : Math.fround(signed));
}

class EncodeError extends Error {}

const fail = (message: string): never => {
  throw new EncodeError(message);
};

export type EncodeResult = { ok: true; bytes: Uint8Array } | { ok: false; problem: string };

/** I byte da scrivere nel campo per ottenere quel valore. */
export function encodeValue(type: FieldType, size: number, text: string, options: CobolOptions): EncodeResult {
  try {
    const bytes = encode(type, size, text, options);
    return { ok: true, bytes };
  } catch (error) {
    if (error instanceof EncodeError) return { ok: false, problem: error.message };
    throw error;
  }
}

function encode(type: FieldType, size: number, text: string, options: CobolOptions): Uint8Array {
  if (type.kind === 'float') return encodeFloat(type.double, text.trim(), options.float);
  if (type.kind === 'number') return encodeNumber(type, size, text.trim());
  if (type.encoding === 'raw') {
    if (!/^[\da-f]*$/i.test(text) || text.length !== size * 2) return fail(`servono ${size * 2} cifre esadecimali`);
    return Uint8Array.from({ length: size }, (_, i) => Number.parseInt(text.slice(i * 2, i * 2 + 2), 16));
  }
  if (type.encoding === 'utf16') {
    if (text.length > size / 2) return fail(`al massimo ${size / 2} caratteri`);
    return Uint8Array.from([...text.padEnd(size / 2)].flatMap((char) => char.split('').flatMap((unit) => [unit.charCodeAt(0) >> 8, unit.charCodeAt(0) & 0xff])));
  }
  if ([...text].length > size) return fail(`al massimo ${size} caratteri`);
  const encoded = getCodePage(options.codePage).encode(text);
  if (!(encoded instanceof Uint8Array)) return fail(`la code page ${options.codePage} non ha il carattere «${encoded.missing}»`);
  const bytes = new Uint8Array(size).fill(0x40);
  bytes.set(encoded);
  return bytes;
}

/** Le cifre da scrivere nel file, senza virgola. */
function unscaled(type: NumberType, text: string): { negative: boolean; digits: string } {
  const match = /^([+-]?)(\d*)(?:[.,](\d*))?$/.exec(text);
  if (!match || (!match[2] && !match[3])) return fail(text === '' ? 'serve un numero' : `«${text}» non è un numero`);
  let integers = match[2] ?? '';
  let decimals = (match[3] ?? '').replace(/0+$/, '');
  const { scale, scaleFactor } = type;
  if (scaleFactor > 0) {
    if (decimals !== '' || !new RegExp(`0{${scaleFactor}}$`).test(integers.padStart(scaleFactor, '0'))) return fail(`serve un multiplo di 1${'0'.repeat(scaleFactor)}`);
    integers = integers.slice(0, -scaleFactor);
  }
  const places = scaleFactor < 0 ? type.digits - scaleFactor : scale;
  if (decimals.length > places) return fail(places === 0 ? 'il campo non ha decimali' : `al massimo ${places} decimali`);
  decimals = decimals.padEnd(places, '0');
  const digits = (integers + decimals).replace(/^0+/, '');
  if (digits.length > type.digits) return fail(`il numero non entra in ${type.digits} cifre`);
  const negative = match[1] === '-' && digits !== '';
  if (negative && !type.signed) return fail('il campo non ha segno');
  return { negative, digits: digits.padStart(type.digits, '0') };
}

function encodeNumber(type: NumberType, size: number, text: string): Uint8Array {
  // Un campo numerico vuoto è fatto di spazi; nei formati compatti non esiste.
  if (text === '' && type.usage === 'DISPLAY') return new Uint8Array(size).fill(0x40);
  const { negative, digits } = unscaled(type, text);
  if (type.usage === 'COMP-3' || type.usage === 'COMP-3U') {
    const sign = type.usage === 'COMP-3U' ? '' : !type.signed ? 'f' : negative ? 'd' : 'c';
    const nibbles = (digits + sign).padStart(size * 2, '0');
    return Uint8Array.from({ length: size }, (_, i) => Number.parseInt(nibbles.slice(i * 2, i * 2 + 2), 16));
  }
  if (type.usage !== 'DISPLAY') {
    let value = BigInt.asUintN(size * 8, negative ? -BigInt(digits) : BigInt(digits));
    const bytes = new Uint8Array(size);
    for (let i = size - 1; i >= 0; i -= 1) [bytes[i], value] = [Number(value & 0xffn), value >> 8n];
    return type.usage === 'COMP-9' ? bytes.reverse() : bytes;
  }
  const bytes = Array.from(digits, (digit) => 0xf0 | Number(digit));
  // Le Z iniziali nascondono gli zeri non significativi.
  for (let i = 0; i < type.zeroSuppressed && bytes[i] === 0xf0; i += 1) bytes[i] = 0x40;
  if (type.explicitPoint) bytes.splice(type.digits - type.scale, 0, 0x4b);
  if (type.signSeparate) {
    const sign = negative ? 0x60 : 0x4e;
    if (type.signSide === 'leading') bytes.unshift(sign);
    else bytes.push(sign);
  } else if (type.signed) {
    const at = type.signSide === 'leading' ? 0 : bytes.length - 1;
    bytes[at] = (negative ? 0xd0 : 0xc0) | (bytes[at]! & 0x0f);
  }
  return Uint8Array.from(bytes);
}

function encodeFloat(double: boolean, text: string, format: CobolOptions['float']): Uint8Array {
  const value = Number(text.replace(',', '.'));
  if (text === '' || !Number.isFinite(value)) return fail(text === '' ? 'serve un numero' : `«${text}» non è un numero`);
  const view = new DataView(new ArrayBuffer(double ? 8 : 4));
  if (format.startsWith('ieee754')) {
    if (double) view.setFloat64(0, value);
    else view.setFloat32(0, value);
  } else if (value !== 0) {
    let fraction = Math.abs(value);
    let exponent = 64;
    while (fraction >= 1) [fraction, exponent] = [fraction / 16, exponent + 1];
    while (fraction < 1 / 16) [fraction, exponent] = [fraction * 16, exponent - 1];
    const mantissaBits = double ? 56 : 24;
    let mantissa = BigInt(Math.round(fraction * 2 ** mantissaBits));
    if (mantissa >> BigInt(mantissaBits) !== 0n) [mantissa, exponent] = [mantissa >> 4n, exponent + 1];
    if (exponent < 0 || exponent > 127) return fail('il numero non entra nel campo');
    const bits = (BigInt((value < 0 ? 0x80 : 0) | exponent) << BigInt(mantissaBits)) | mantissa;
    if (double) view.setBigUint64(0, bits);
    else view.setUint32(0, Number(bits));
  }
  const bytes = new Uint8Array(view.buffer);
  return format.endsWith('little_endian') ? bytes.reverse() : bytes;
}
