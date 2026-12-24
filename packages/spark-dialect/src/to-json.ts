import { dateWriter, type DateWriter, type Moment } from './date-writer';
import { engineType, type EngineType } from './engine-types';
import { javaDouble, quote } from './json-reader';

/** Le opzioni di una chiamata: le prepara `translate.py`. */
interface WriteSettings {
  pretty: boolean;
  ignoreNullFields: boolean;
  dateFormat?: string;
  timestampFormat?: string;
}

interface Style extends Omit<WriteSettings, 'dateFormat' | 'timestampFormat'> {
  date: DateWriter;
  timestamp: DateWriter;
}

const styles = new Map<string, Style>();

function styleOf(settings: string): Style {
  let found = styles.get(settings);
  if (!found) {
    const { dateFormat = 'yyyy-MM-dd', timestampFormat = "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", ...rest } = JSON.parse(settings) as WriteSettings;
    styles.set(settings, (found = { ...rest, date: dateWriter(dateFormat), timestamp: dateWriter(timestampFormat) }));
  }
  return found;
}

/** to_json() di Spark, partendo da un valore convertito in testo da DuckDB e dal suo tipo. */
export function toJson(text: string, type: string, settings: string): string {
  const parsed = engineType(type);
  if (parsed.kind === 'simple') throw new Error('[DATATYPE_MISMATCH.INVALID_JSON_SCHEMA] to_json() vuole una struct, un array o una map: per una colonna sola usa to_json(struct(colonna)).');
  return new JsonWriter(text, styleOf(settings)).write(parsed, 0) ?? 'null';
}

/** Rilegge il testo di DuckDB: i valori con caratteri particolari sono tra apici, NULL senza apici è un null. */
class JsonWriter {
  private at = 0;

  constructor(
    private readonly text: string,
    private readonly style: Style,
  ) {}

  /** Il JSON del valore alla posizione corrente, o null. */
  write(type: EngineType, depth: number): string | null {
    if (type.kind === 'simple') {
      const value = this.token();
      return value === null ? null : scalar(value, type.name, this.style);
    }
    if (this.skip('NULL')) return null;
    if (type.kind === 'list') {
      const items = this.items('[', ']', () => this.write(type.element, depth) ?? 'null');
      return this.style.pretty ? (items.length ? `[ ${items.join(', ')} ]` : '[ ]') : `[${items.join(',')}]`;
    }
    const colon = this.style.pretty ? ' : ' : ':';
    let entries: string[];
    if (type.kind === 'map') {
      entries = this.items('{', '}', () => {
        const key = keyText(this.token(type.key) ?? '', type.key);
        this.expect('=');
        return `${quote(key, false)}${colon}${this.write(type.value, depth + 1) ?? 'null'}`;
      });
    } else {
      let index = 0;
      entries = this.items('{', '}', () => {
        const field = type.fields[index++]!;
        this.token();
        this.expect(': ');
        const value = this.write(field.type, depth + 1);
        return value === null && this.style.ignoreNullFields ? '' : `${quote(field.name, false)}${colon}${value ?? 'null'}`;
      }).filter((entry) => entry !== '');
    }
    if (!this.style.pretty) return `{${entries.join(',')}}`;
    const indent = '  '.repeat(depth);
    return entries.length ? `{\n${entries.map((entry) => `${indent}  ${entry}`).join(',\n')}\n${indent}}` : '{ }';
  }

  private items(open: string, close: string, read: () => string): string[] {
    this.expect(open);
    const items: string[] = [];
    if (this.skip(close)) return items;
    do items.push(read());
    while (this.skip(', '));
    this.expect(close);
    return items;
  }

  private token(type?: EngineType): string | null {
    if (type && type.kind !== 'simple') throw new Error('to_json() non supporta ancora le map che hanno per chiave un array, una struct o una map.');
    const pattern = this.text[this.at] === "'" ? /'(?:[^'\\]|\\.)*'/sy : /[^,\]}=]*/y;
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (found === undefined) return this.fail();
    this.at += found.length;
    if (found.startsWith("'")) return found.slice(1, -1).replace(/\\(.)/gs, '$1');
    return found === 'NULL' ? null : found;
  }

  private skip(part: string): boolean {
    if (!this.text.startsWith(part, this.at)) return false;
    this.at += part.length;
    return true;
  }

  private expect(part: string): void {
    if (!this.skip(part)) this.fail();
  }

  private fail(): never {
    throw new Error('to_json() non riesce a leggere questo valore: converti in STRING i campi di tipo insolito.');
  }
}

const isNumber = (type: string) => /^(?:U?(?:TINY|SMALL|BIG|HUGE)INT|U?INTEGER)$/.test(type);

function scalar(value: string, type: string, style: Style): string {
  if (isNumber(type) || type === 'BOOLEAN') return value;
  if (type === 'DOUBLE' || type === 'FLOAT') return double(value);
  if (type.startsWith('DECIMAL')) return javaDecimal(value);
  if (type === 'DATE') return quote(style.date(moment(value)), false);
  if (type.startsWith('TIMESTAMP')) return quote(style.timestamp(moment(value)), false);
  if (type === 'BLOB') return `"${btoa(value.replace(/\\x(..)/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))))}"`;
  if (type === 'VARCHAR') return quote(value, false);
  throw new Error(`to_json() non supporta ancora il tipo ${type}: converti il campo in STRING.`);
}

/** Spark scrive le chiavi con la loro forma interna: per le date sono i giorni dal 1970, per gli istanti i microsecondi. */
function keyText(value: string, type: EngineType): string {
  const name = type.kind === 'simple' ? type.name : '';
  if (name === 'DATE') return String(moment(value).date.getTime() / 86_400_000);
  if (name.startsWith('TIMESTAMP')) {
    const { date, nanos } = moment(value);
    return String(BigInt(date.getTime()) * 1000n + BigInt((nanos ?? 0) / 1000));
  }
  if (name === 'DOUBLE' || name === 'FLOAT') return double(value).replaceAll('"', '');
  if (name.startsWith('DECIMAL')) return javaDecimal(value);
  if (name === 'VARCHAR' || name === 'BOOLEAN' || isNumber(name)) return value;
  throw new Error(`to_json() non supporta ancora le map con chiavi di tipo ${name}: converti le chiavi in STRING.`);
}

const double = (value: string) => javaDouble(Number(value.replace(/^nan$/, 'NaN').replace(/inf$/, 'Infinity')));

/** Come BigDecimal.toString() di Java, che passa alla notazione scientifica sotto il milionesimo. */
function javaDecimal(value: string): string {
  const [, sign, whole, fraction = ''] = /^(-?)(\d*)(?:\.(\d*))?$/.exec(value)!;
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const exponent = digits.length - 1 - fraction.length;
  if (exponent >= -6) return `${sign}${whole || '0'}${fraction && `.${fraction}`}`;
  return `${sign}${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}E${exponent}`;
}

/** 2026-01-02 oppure 2026-01-02 03:04:05.12, con +00 in fondo se il tipo ha il fuso. */
function moment(value: string): Moment {
  const [, year, month, day, hours, minutes, seconds, fraction = ''] = /^(\d+)-(\d\d)-(\d\d)(?: (\d\d):(\d\d):(\d\d)(?:\.(\d+))?(?:\+00)?)?$/.exec(value) ?? [];
  if (year === undefined) throw new Error(`to_json() non supporta la data ${value}.`);
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (hours === undefined) return { date, nanos: null };
  // I secondi restano interi: la parte decimale sta solo in `nanos`.
  date.setUTCHours(Number(hours), Number(minutes), Number(seconds));
  return { date, nanos: Number(fraction.padEnd(9, '0')) };
}
