import { floatText, type Column, type ColumnType, type Value } from '@spark-lab/sources';
import { parseSparkDate, parseSparkDays, parseSparkLocalTimestamp, parseSparkTimestamp, secondsToTimestamp } from './datetime';
import { datePattern } from './date-pattern';
import { valueText } from './engine-values';
import { copy, JsonError, Reader } from './json-reader';

interface JsonOptions {
  /** Fermarsi sulle date sbagliate che Spark 2 accettava, come Spark 3. */
  legacyDateErrors: boolean;
  /** I formati di Java indicati nelle opzioni; senza, valgono quelli standard. */
  dateFormat?: string;
  timestampFormat?: string;
  timestampNtzFormat?: string;
}

/** Cosa serve per leggere una riga: lo prepara `translate.py` dallo schema e dalle opzioni. */
export interface JsonSchema extends JsonOptions {
  type: ColumnType;
  /** Un errore ferma la query invece di dare null. */
  failFast: boolean;
  /** Il campo che riceve il testo delle righe rovinate, se è nello schema. */
  corruptColumn: string;
}

/** Un valore letto solo in parte: Spark tiene i campi buoni e mette null negli altri. */
class PartialError extends JsonError {
  constructor(readonly value: Value) {
    super();
  }
}

const INTEGER_BITS = { tinyint: 8, smallint: 16, int: 32, bigint: 64 } as const;

/** Lo schema è lo stesso per tutte le righe. */
let lastSchema: { text: string; schema: JsonSchema } | null = null;

/** Il risultato nella forma testuale che DuckDB converte nel tipo richiesto. */
export function fromJsonText(json: string, schemaText: string): string | null {
  if (lastSchema?.text !== schemaText) lastSchema = { text: schemaText, schema: JSON.parse(schemaText) as JsonSchema };
  const { schema } = lastSchema;
  const value = fromJson(json, schema);
  return value === null ? null : valueText(value, schema.type);
}

/** Il valore di from_json, con le stesse regole di Spark per i dati rovinati o del tipo sbagliato. */
export function fromJson(json: string, schema: JsonSchema): Value {
  const { type, failFast, corruptColumn } = schema;
  const corruptIndex = type.kind === 'struct' ? type.fields.findIndex((field) => field.name === corruptColumn) : -1;
  // Il campo per le righe rovinate non si cerca nel JSON.
  const known = type.kind === 'struct' && corruptIndex >= 0 ? { ...type, fields: type.fields.filter((_, i) => i !== corruptIndex) } : type;
  const complete = (value: Value, isBad: boolean): Value => {
    if (type.kind !== 'struct') return value;
    const fields = Array.isArray(value) ? value : (known as { fields: Column[] }).fields.map(() => null);
    return corruptIndex < 0 ? fields : [...fields.slice(0, corruptIndex), isBad ? json : null, ...fields.slice(corruptIndex)];
  };
  try {
    const reader = new Reader(json, { nonNumeric: true });
    if (reader.current === null) return null;
    return complete(readRoot(reader, known, schema), false);
  } catch (error) {
    if (!(error instanceof JsonError)) throw error;
    if (failFast) throw new Error(`[MALFORMED_RECORD_IN_PARSING] JSON non valido per lo schema richiesto: ${json.slice(0, 200)}`);
    return complete(error instanceof PartialError ? error.value : null, true);
  }
}

function readRoot(reader: Reader, type: ColumnType, options: JsonOptions): Value {
  const { kind } = reader.current!;
  // Un oggetto dove serve un array di oggetti vale come array di un elemento.
  if (type.kind === 'array' && type.element.kind === 'struct' && kind === '{') {
    try {
      return [readStruct(reader, type.element.fields, options)];
    } catch (error) {
      throw error instanceof PartialError ? new PartialError([error.value]) : error;
    }
  }
  const value = readValue(reader, type, options);
  if (value === null) throw new JsonError();
  return value;
}

function readStruct(reader: Reader, fields: readonly Column[], options: JsonOptions): Value {
  const row: Value[] = fields.map(() => null);
  let isPartial = false;
  while (reader.nextUntil('}')) {
    const index = fields.findIndex((field) => field.name === reader.currentName);
    if (index < 0) {
      reader.skipChildren();
      continue;
    }
    try {
      row[index] = readValue(reader, fields[index]!.type, options);
    } catch (error) {
      if (!(error instanceof JsonError)) throw error;
      isPartial = true;
      if (error instanceof PartialError) row[index] = error.value;
      else reader.skipChildren();
    }
  }
  if (isPartial) throw new PartialError(row);
  return row;
}

/** Un elemento sbagliato fa perdere tutto l'array, uno parziale no. */
function readArray(reader: Reader, element: ColumnType, options: JsonOptions): Value {
  const items: Value[] = [];
  let isPartial = false;
  while (reader.nextUntil(']')) {
    try {
      items.push(readValue(reader, element, options));
    } catch (error) {
      if (!(error instanceof PartialError)) throw error;
      isPartial = true;
      items.push(error.value);
    }
  }
  if (isPartial) throw new PartialError(items);
  return items;
}

/** Come per gli array, ma la map si legge comunque fino in fondo. */
function readMap(reader: Reader, type: ColumnType, options: JsonOptions): Value {
  const entries: Value[] = [];
  let isPartial = false;
  let isWrong = false;
  while (reader.nextUntil('}')) {
    const name = reader.currentName;
    try {
      entries.push([name, readValue(reader, type, options)]);
    } catch (error) {
      if (!(error instanceof JsonError)) throw error;
      isPartial = true;
      if (error instanceof PartialError) entries.push([name, error.value]);
      else {
        isWrong = true;
        reader.skipChildren();
      }
    }
  }
  if (isWrong) throw new JsonError();
  if (isPartial) throw new PartialError(entries);
  return entries;
}

function readValue(reader: Reader, type: ColumnType, options: JsonOptions): Value {
  if (reader.current?.kind === 'field') reader.next();
  const token = reader.current;
  if (token === null || (token.kind === 'literal' && token.text === 'null')) return null;

  switch (type.kind) {
    case 'struct':
      if (token.kind === '{') return readStruct(reader, type.fields, options);
      break;
    case 'array':
      if (token.kind === '[') return readArray(reader, type.element, options);
      break;
    case 'map':
      if (token.kind === '{') return readMap(reader, type.value, options);
      break;
    case 'string':
      return token.kind === 'string' ? reader.textValue() : copy(reader, true);
    default:
      if (token.kind === 'string' && type.kind === 'binary') return hexText(reader.bytes());
      if (token.kind === 'string') return readText(reader.textValue(), type, options);
      if (token.kind === 'literal') return readLiteral(token.source, type, options);
  }
  throw new JsonError();
}

const isWhole = (source: string) => /^-?\d+$/.test(source);

/** true, false e numeri scritti senza virgolette. */
function readLiteral(source: string, type: ColumnType, options: JsonOptions): Value {
  if (type.kind === 'boolean') {
    if (source === 'true' || source === 'false') return source;
    throw new JsonError();
  }
  const isNumber = /^-?\d/.test(source);
  switch (type.kind) {
    case 'tinyint':
    case 'smallint':
    case 'int':
    case 'bigint': {
      if (!isWhole(source)) break;
      const value = BigInt(source);
      const bits = INTEGER_BITS[type.kind];
      if (BigInt.asIntN(bits, value) !== value) break;
      return String(value);
    }
    case 'float':
    case 'double':
      if (isNumber) return floatingText(Number(source), type.kind);
      return readText(source, type, options);
    case 'decimal':
      if (isNumber) return decimalText(source, type.precision, type.scale);
      break;
    case 'timestamp':
      // Un numero sono i secondi dal 1970.
      if (isWhole(source)) {
        const seconds = BigInt(source);
        if (BigInt.asIntN(64, seconds) === seconds) return secondsToTimestamp(seconds);
      }
  }
  throw new JsonError();
}

const NON_NUMERIC: Record<string, string> = {
  NaN: 'NaN',
  '+INF': 'Infinity',
  '+Infinity': 'Infinity',
  Infinity: 'Infinity',
  '-INF': '-Infinity',
  '-Infinity': '-Infinity',
};

/** Quello che Spark 2 leggeva, correggendo per esempio il 30 febbraio in 2 marzo: Spark 3 preferisce fermarsi. */
const LEGACY_DATE = /^\s*\d+-\d+-\d+/;
const LEGACY_TIMESTAMP = /^\s*\d+-\d+-\d+ \d+:\d+:\d+/;

const legacyError = (text: string, format?: string) =>
  new Error(
    `[INCONSISTENT_BEHAVIOR_CROSS_VERSION] "${text.slice(0, 100)}" ${format === undefined ? 'non è una data valida' : `non segue il formato ${format}`}, ma Spark 2 l'avrebbe letta lo stesso: Spark 3 ferma la query. Leggi il campo come STRING, oppure usa Spark 4, che dà NULL.`,
  );

const FORMAT_OPTIONS = { date: 'dateFormat', timestamp: 'timestampFormat', timestamp_ntz: 'timestampNtzFormat' } as const;

function readFormatted(text: string, kind: keyof typeof FORMAT_OPTIONS, format: string, options: JsonOptions): Value {
  if (text === '') throw new JsonError();
  const pattern = datePattern(format);
  const value = kind === 'date' ? pattern.date(text) : pattern.timestamp(text, kind === 'timestamp');
  if (value !== null) return value;
  // Un fuso di troppo dà sempre null: Spark non prova con il formato vecchio.
  const isZoneError = kind === 'timestamp_ntz' && pattern.hasZone(text);
  if (options.legacyDateErrors && !isZoneError && pattern.wasAccepted(text, kind === 'date' ? Infinity : 294_246)) throw legacyError(text, format);
  throw new JsonError();
}

function readText(text: string, type: ColumnType, options: JsonOptions): Value {
  if (type.kind === 'date' || type.kind === 'timestamp' || type.kind === 'timestamp_ntz') {
    const format = options[FORMAT_OPTIONS[type.kind]];
    if (format !== undefined) return readFormatted(text, type.kind, format, options);
  }
  let value: string | null = null;
  switch (type.kind) {
    case 'float':
    case 'double':
      value = NON_NUMERIC[text] ?? null;
      break;
    case 'decimal': {
      const plain = text.replaceAll(',', '');
      if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(plain)) return decimalText(plain, type.precision, type.scale);
      break;
    }
    case 'date':
      value = parseSparkDate(text);
      if (value === null && options.legacyDateErrors && LEGACY_DATE.test(text)) throw legacyError(text);
      value ??= parseSparkDays(text);
      break;
    case 'timestamp':
      value = parseSparkTimestamp(text);
      if (value === null && options.legacyDateErrors && LEGACY_TIMESTAMP.test(text)) throw legacyError(text);
      break;
    case 'timestamp_ntz':
      value = parseSparkLocalTimestamp(text);

  }
  if (value === null) throw new JsonError();
  return value;
}

const floatingText = (value: number, kind: 'float' | 'double') => (kind === 'float' ? floatText(Math.fround(value)) : Object.is(value, -0) ? '-0' : String(value));

/** Arrotonda alla scala richiesta (metà lontano da zero). */
function decimalText(source: string, precision: number, scale: number): string {
  const [, sign, integers = '', decimals = '', exponent = '0'] = /^([+-]?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(source)!;
  const shift = Number(exponent) - decimals.length + scale;
  if (shift > 400 && /[1-9]/.test(integers + decimals)) throw new JsonError();
  let digits = BigInt(integers + decimals);
  if (shift >= 0 && digits > 0n) digits *= 10n ** BigInt(shift);
  else if (digits > 0n) {
    const unit = 10n ** BigInt(Math.min(-shift, integers.length + decimals.length + 1));
    digits = (digits * 2n + unit) / (unit * 2n);
  }
  if (digits >= 10n ** BigInt(precision)) throw new JsonError();
  const text = String(digits).padStart(scale + 1, '0');
  return `${sign === '-' && digits > 0n ? '-' : ''}${scale > 0 ? `${text.slice(0, -scale)}.${text.slice(-scale)}` : text}`;
}

const hexText = (bytes: readonly number[]) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
