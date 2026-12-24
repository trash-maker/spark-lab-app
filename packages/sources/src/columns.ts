/** Tipo di colonna di Spark, senza legami con un motore SQL. */
export type ColumnType =
  | { kind: SimpleKind }
  | { kind: 'decimal'; precision: number; scale: number }
  | { kind: 'array'; element: ColumnType }
  | { kind: 'map'; key: ColumnType; value: ColumnType }
  | { kind: 'struct'; fields: Column[] };

export type SimpleKind =
  | 'string'
  | 'boolean'
  | 'tinyint'
  | 'smallint'
  | 'int'
  | 'bigint'
  | 'float'
  | 'double'
  | 'binary'
  | 'date'
  | 'timestamp'
  | 'timestamp_ntz';

export interface Column {
  name: string;
  type: ColumnType;
}

/**
 * Testo per i valori semplici (i byte in esadecimale), liste per quelli annidati:
 * gli elementi di un array, i campi di una struct nell'ordine dello schema, le coppie [chiave, valore] di una map.
 */
export type Value = string | null | Value[];

/** Il tipo come lo scrive Spark. */
export function typeName(type: ColumnType): string {
  switch (type.kind) {
    case 'array':
      return `array<${typeName(type.element)}>`;
    case 'map':
      return `map<${typeName(type.key)},${typeName(type.value)}>`;
    case 'struct':
      return `struct<${type.fields.map((field) => `${field.name}:${typeName(field.type)}`).join(',')}>`;
    case 'decimal':
      return `decimal(${type.precision},${type.scale})`;
    default:
      return type.kind;
  }
}

/** Il primo nome che compare due volte nello stesso livello: in Spark sarebbe ambiguo. */
export function duplicateColumn(columns: readonly Column[]): string | null {
  const seen = new Set<string>();
  for (const { name, type } of columns) {
    if (seen.has(name.toUpperCase())) return name;
    seen.add(name.toUpperCase());
    const nested = duplicateInside(type);
    if (nested !== null) return nested;
  }
  return null;
}

function duplicateInside(type: ColumnType): string | null {
  if (type.kind === 'array') return duplicateInside(type.element);
  if (type.kind === 'map') return duplicateInside(type.key) ?? duplicateInside(type.value);
  return type.kind === 'struct' ? duplicateColumn(type.fields) : null;
}

export type ParsedValue = { ok: true; value: string } | { ok: false; problem: string };

const INTEGER_BITS = { tinyint: 8n, smallint: 16n, int: 32n, bigint: 64n } as const;

/** Controlla un valore scritto a mano e lo riporta nella forma usata per il suo tipo. */
export function parseValue(type: ColumnType, text: string): ParsedValue {
  const ok = (value: string): ParsedValue => ({ ok: true, value });
  const failed = (problem: string): ParsedValue => ({ ok: false, problem });
  const trimmed = text.trim();
  switch (type.kind) {
    case 'string':
      return ok(text);
    case 'boolean':
      return /^(true|false)$/i.test(trimmed) ? ok(trimmed.toLowerCase()) : failed('scrivi true o false');
    case 'tinyint':
    case 'smallint':
    case 'int':
    case 'bigint': {
      if (!/^[+-]?\d+$/.test(trimmed)) return failed(`«${trimmed}» non è un numero intero`);
      const value = BigInt(trimmed.replace('+', ''));
      const limit = 1n << (INTEGER_BITS[type.kind] - 1n);
      return value >= -limit && value < limit ? ok(String(value)) : failed(`il numero non entra in un ${type.kind}`);
    }
    case 'float':
    case 'double': {
      if (/^(NaN|-?Infinity)$/.test(trimmed)) return ok(trimmed);
      if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return failed(`«${trimmed}» non è un numero`);
      return ok(type.kind === 'float' ? floatText(Math.fround(Number(trimmed))) : doubleText(Number(trimmed)));
    }
    case 'decimal': {
      const [, sign, integers = '', decimals = ''] = /^([+-]?)(\d*)\.?(\d*)$/.exec(trimmed) ?? [];
      if (sign === undefined || integers + decimals === '') return failed(`«${trimmed}» non è un numero`);
      if (decimals.replace(/0+$/, '').length > type.scale) return failed(type.scale === 0 ? 'il campo non ha decimali' : `al massimo ${type.scale} decimali`);
      const whole = integers.replace(/^0+(?=\d)/, '') || '0';
      if (whole !== '0' && whole.length > type.precision - type.scale) return failed(`il numero non entra in ${typeName(type)}`);
      const fraction = decimals.slice(0, type.scale).padEnd(type.scale, '0');
      const isZero = /^0*$/.test(whole + fraction);
      return ok(`${sign === '-' && !isZero ? '-' : ''}${whole}${type.scale > 0 ? `.${fraction}` : ''}`);
    }
    case 'date':
      return isDate(trimmed) ? ok(trimmed) : failed('scrivi la data come 2026-12-31');
    case 'timestamp':
    case 'timestamp_ntz': {
      const [, date, time, fraction = ''] = /^(\d{4}-\d\d-\d\d)(?:[ T]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(\.\d{1,6})?)?$/.exec(trimmed) ?? [];
      if (date === undefined || !isDate(date)) return failed('scrivi data e ora come 2026-12-31 18:30:00');
      const full = time === undefined ? '00:00:00' : time.length === 5 ? `${time}:00` : time;
      return ok(`${date} ${full}${fraction.replace(/\.?0+$/, '')}`);
    }
    case 'binary':
      return /^([\dA-F]{2})*$/i.test(trimmed) ? ok(trimmed.toUpperCase()) : failed('scrivi i byte in esadecimale, per esempio 0A1B');
    default:
      return failed('i valori annidati non si modificano qui');
  }
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Come String(), ma tiene il segno dello zero negativo. */
export const doubleText = (value: number): string => (Object.is(value, -0) ? '-0' : String(value));

/** Il testo più corto che identifica un numero a 32 bit: 0.1, non 0.10000000149011612. */
export function floatText(value: number): string {
  if (!Number.isFinite(value) || value === 0) return doubleText(value);
  for (let digits = 1; digits < 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return String(short);
  }
  return String(Number(value.toPrecision(9)));
}
