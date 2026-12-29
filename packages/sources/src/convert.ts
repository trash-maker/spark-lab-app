import { doubleText, floatText, parseValue, typeName, type Column, type ColumnType, type Value } from './columns';

/** Quanti valori non sono passati interi al nuovo tipo. */
export interface ConversionLosses {
  /** Diventati null. */
  lost: number;
  /** Arrotondati, o senza l'ora. */
  rounded: number;
}

const NUMERIC = ['tinyint', 'smallint', 'int', 'bigint', 'float', 'double', 'decimal'];

/** Porta un valore a un altro tipo. Se non ci sta diventa null, e lo si conta in `losses`. */
export function convertValue(value: Value, from: ColumnType, to: ColumnType, losses: ConversionLosses): Value {
  if (value === null || typeName(from) === typeName(to)) return value;
  const lose = () => {
    losses.lost += 1;
    return null;
  };
  if (Array.isArray(value)) {
    if (from.kind === 'array' && to.kind === 'array') return value.map((item) => convertValue(item, from.element, to.element, losses));
    if (from.kind === 'struct' && to.kind === 'struct') return convertFields(value, from.fields, to.fields, losses);
    if (from.kind === 'map' && to.kind === 'map') return convertMap(value, from, to, losses) ?? lose();
    return lose();
  }
  const text = scalarText(value, from, to);
  const parsed = text === null ? null : to.kind === 'string' ? { ok: true as const, value: text } : parseValue(to, text);
  if (!parsed?.ok) return lose();
  if (isRounded(value, parsed.value, from, to)) losses.rounded += 1;
  return parsed.value;
}

function convertFields(values: Value[], from: Column[], to: Column[], losses: ConversionLosses): Value[] {
  from.forEach(({ name }, i) => {
    if (values[i] !== null && !to.some((field) => field.name === name)) losses.lost += 1;
  });
  return to.map(({ name, type }) => {
    const at = from.findIndex((field) => field.name === name);
    return at < 0 ? null : convertValue(values[at] ?? null, from[at]!.type, type, losses);
  });
}

type MapType = Extract<ColumnType, { kind: 'map' }>;

/** null se due chiavi diventano uguali, o se una non si converte: in una map non può succedere. */
function convertMap(entries: Value[], from: MapType, to: MapType, losses: ConversionLosses): Value[] | null {
  const trial: ConversionLosses = { lost: 0, rounded: 0 };
  const keys = (entries as Value[][]).map(([key]) => convertValue(key!, from.key, to.key, trial));
  if (trial.lost > 0 || new Set(keys.map((key) => JSON.stringify(key))).size < keys.length) return null;
  losses.rounded += trial.rounded;
  return (entries as Value[][]).map((entry, i) => [keys[i]!, convertValue(entry[1] ?? null, from.value, to.value, losses)]);
}

/** Il valore scritto come lo vuole il nuovo tipo; null se tra i due non c'è una conversione. */
function scalarText(value: string, from: ColumnType, to: ColumnType): string | null {
  if (['array', 'map', 'struct'].includes(to.kind)) return null;
  if (from.kind === 'binary') return to.kind === 'string' ? decodeHex(value) : null;
  if (to.kind === 'binary') return from.kind === 'string' ? [...new TextEncoder().encode(value)].map((byte) => byte.toString(16).padStart(2, '0')).join('') : null;
  if (from.kind === 'boolean' && NUMERIC.includes(to.kind)) return value === 'true' ? '1' : '0';
  if (to.kind === 'boolean' && NUMERIC.includes(from.kind)) return Number(value) === 0 ? 'false' : 'true';
  if (to.kind === 'date' && from.kind.startsWith('timestamp')) return value.slice(0, 10);
  if (from.kind === 'float' && to.kind === 'double') return doubleText(Math.fround(Number(value)));
  // 3.00 è un intero, 3.50 no: i decimali che contano non si buttano via.
  return NUMERIC.includes(from.kind) && NUMERIC.includes(to.kind) ? value.replace(/\.0+$/, '') : value;
}

function decodeHex(hex: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16)));
  } catch {
    return null;
  }
}

function isRounded(before: string, after: string, from: ColumnType, to: ColumnType): boolean {
  if (to.kind === 'date' && from.kind.startsWith('timestamp')) return !before.endsWith(' 00:00:00');
  if (to.kind === 'boolean' && NUMERIC.includes(from.kind)) return Number(before) !== 0 && Number(before) !== 1;
  if (to.kind !== 'float' && to.kind !== 'double') return false;
  if (!NUMERIC.includes(from.kind)) return false;
  const number = to.kind === 'float' ? Math.fround(Number(after)) : Number(after);
  if (from.kind === 'float') return false;
  if (from.kind === 'double') return !Object.is(number, Number(before));
  // Interi e decimali sono esatti: si confrontano cifra per cifra con quello che si rilegge.
  const shown = to.kind === 'float' ? floatText(number) : doubleText(number);
  const plain = (text: string) => (text.includes('.') ? text.replace(/\.?0+$/, '') : text);
  if (!/^-?\d+$/.test(plain(before))) return plain(before) !== plain(shown);
  return !Number.isInteger(number) || BigInt(number) !== BigInt(plain(before));
}
