import { dateText, dayStart, timestampText, zoneOffset } from './datetime';
import { MONTHS } from './date-names';
import { legacyPattern } from './legacy-date-pattern';

type Field = 'era' | 'year' | 'month' | 'day' | 'dayOfYear' | 'hour' | 'clockHour' | 'hour12' | 'clockHour12' | 'half' | 'minute' | 'second' | 'nano';

/** Quello che si è letto: `zone` è un fuso ancora da interpretare, `offset` uno scarto in millisecondi. */
type Parsed = Partial<Record<Field, number>> & { zone?: string; offset?: number };

interface NumberPart {
  kind: 'number';
  field: Field;
  min: number;
  max: number;
  sign: 'never' | 'normal' | 'exceeds';
  /** Le cifre da lasciare ai numeri attaccati subito dopo. */
  reserved: number;
  /** Un anno di due cifre è tra il 2000 e il 2099. */
  isShortYear?: boolean;
  isFraction?: boolean;
}

/** Legge da una posizione e dà quella dopo, oppure -1. */
type Read = (text: string, at: number, parsed: Parsed) => number;

type Part = NumberPart | { kind: 'read'; read: Read } | { kind: 'optional'; parts: Part[] };

/** Il formato non è valido per Java: Spark dà NULL. */
class InvalidPattern extends Error {}

const invalid = (): never => {
  throw new InvalidPattern();
};

function setField(parsed: Parsed, field: Field | 'offset', value: number): boolean {
  if (parsed[field] !== undefined && parsed[field] !== value) return false;
  parsed[field] = value;
  return true;
}

function readNumber(part: NumberPart, text: string, start: number, parsed: Parsed): number {
  const { field, min, max, sign } = part;
  let at = start;
  const mark = text[at];
  if (mark === '+' || mark === '-') {
    if (sign === 'never' || (sign === 'normal' && mark === '+')) return -1;
    at += 1;
  }
  const digitsUpTo = (width: number) => /^\d*/.exec(text.slice(at, at + width))![0].length;
  let length = digitsUpTo(max + part.reserved);
  if (part.reserved > 0) length = Math.min(length, Math.max(min, length - part.reserved));
  if (length < min) return -1;
  if (sign === 'exceeds' && ((mark === '+' && length <= min) || (mark !== '+' && mark !== '-' && length > min))) return -1;
  const digits = text.slice(at, at + length);
  let value = Number(digits);
  if (mark === '-') {
    if (value === 0) return -1;
    value = -value;
  }
  if (part.isShortYear) value += 2000;
  if (part.isFraction) value = Number(digits.padEnd(9, '0'));
  return setField(parsed, field, value) ? at + length : -1;
}

function readParts(parts: readonly Part[], text: string, start: number, parsed: Parsed): number {
  let at = start;
  for (const part of parts) {
    if (part.kind === 'number') at = readNumber(part, text, at, parsed);
    else if (part.kind === 'read') at = part.read(text, at, parsed);
    else {
      const attempt = { ...parsed };
      const end = readParts(part.parts, text, at, attempt);
      if (end < 0) continue;
      Object.assign(parsed, attempt);
      at = end;
    }
    if (at < 0) return -1;
  }
  return at;
}

const literal = (value: string): Part => ({
  kind: 'read',
  read: (text, at) => (text.slice(at, at + value.length).toLowerCase() === value.toLowerCase() ? at + value.length : -1),
});

const names = (field: Field, options: readonly string[], first = 0): Part => ({
  kind: 'read',
  read: (text, at, parsed) => {
    const index = options.findIndex((name) => text.slice(at, at + name.length).toLowerCase() === name.toLowerCase());
    return index >= 0 && setField(parsed, field, index + first) ? at + options[index]!.length : -1;
  },
});

/** Uno scarto da UTC come +01:00. `zero` è il testo ammesso per UTC. */
function offset(shape: RegExp, zero: string): Part {
  return {
    kind: 'read',
    read: (text, at, parsed) => {
      if (zero !== '' && text.slice(at, at + zero.length).toUpperCase() === zero) return setField(parsed, 'offset', 0) ? at + zero.length : -1;
      shape.lastIndex = at;
      const match = shape.exec(text);
      if (!match) return -1;
      const [all, sign, hours, minutes = '0', seconds = '0'] = match;
      const size = (Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds);
      return setField(parsed, 'offset', (sign === '-' ? -size : size) * 1000) ? at + all.length : -1;
    },
  };
}

const HOURS = '([+-])(\\d\\d)';
const SIXTY = '([0-5]\\d)';
const OFFSET_SHAPES = [
  new RegExp(`${HOURS}${SIXTY}?`, 'y'),
  new RegExp(`${HOURS}${SIXTY}`, 'y'),
  new RegExp(`${HOURS}:${SIXTY}`, 'y'),
  new RegExp(`${HOURS}${SIXTY}${SIXTY}?`, 'y'),
  new RegExp(`${HOURS}:${SIXTY}(?::${SIXTY})?`, 'y'),
];

const localizedOffset = (isFull: boolean): Part => {
  const { read } = offset(new RegExp(isFull ? `GMT${HOURS}:${SIXTY}(?::${SIXTY})?` : `GMT([+-])(\\d\\d?)(?::${SIXTY}(?::${SIXTY})?)?`, 'iy'), '') as { read: Read };
  return {
    kind: 'read',
    read: (text, at, parsed) => {
      if (/^GMT(?![+-])/i.test(text.slice(at, at + 4))) return setField(parsed, 'offset', 0) ? at + 3 : -1;
      return read(text, at, parsed);
    },
  };
};

/** Le sigle più comuni che il browser non conosce, o che per lui sono uno scarto fisso. */
const ZONE_NAMES: Record<string, string> = {
  PST: 'America/Los_Angeles',
  PDT: 'America/Los_Angeles',
  MST: 'America/Denver',
  MDT: 'America/Denver',
  CST: 'America/Chicago',
  CDT: 'America/Chicago',
  EST: 'America/New_York',
  EDT: 'America/New_York',
  CEST: 'Europe/Paris',
  BST: 'Europe/London',
  JST: 'Asia/Tokyo',
  IST: 'Asia/Kolkata',
};

/** Sigle che in Java non sono nomi di fusi: valgono solo con `z`. */
const NOT_REGIONS = /^(?:EST|MST|HST|ROC|PST|CST|CTT|IST|JST)$/i;

/** Un fuso per intero: +01:00, UTC+01:00, Europe/Rome. Con `z` anche le sigle, come PST. */
const zone = (hasNames: boolean): Part => ({
  kind: 'read',
  read: (text, at, parsed) => {
    const candidate = /^(?:(?:UTC|GMT|UT)?[+-]\d\d:[0-5]\d(?::[0-5]\d)?|(?:UTC|GMT|UT)(?=[+-])|[A-Z][A-Z0-9_]*(?:[/+-][A-Z0-9_]+)*)/i.exec(text.slice(at))?.[0];
    if (candidate === undefined) return -1;
    const known = hasNames ? ZONE_NAMES[candidate.toUpperCase()] : undefined;
    const name = known ?? (/^(?:UTC|GMT|UT)?[+-]/i.test(candidate) ? candidate.toUpperCase() : candidate[0]!.toUpperCase() + candidate.slice(1));
    if ((!hasNames && NOT_REGIONS.test(name)) || zoneOffset(name, 0) === null) {
      // Un null sarebbe un risultato sbagliato: Java conosce anche i nomi estesi, come Central European Time.
      if (hasNames && /^(?:[A-Z]{3,5}$|(?:[A-Z][a-z]+ )+Time)/.test(text.slice(at))) throw new Error(`Il fuso "${text.slice(at, at + 60)}" non è ancora supportato: usa un nome come Europe/Rome o uno scarto come +01:00.`);
      return -1;
    }
    if (parsed.zone !== undefined && parsed.zone !== name) return -1;
    parsed.zone = name;
    return at + candidate.length;
  },
});

const number = (field: Field, count: number): NumberPart =>
  count === 1
    ? { kind: 'number', field, min: 1, max: 19, sign: 'normal', reserved: 0 }
    : count === 2
      ? { kind: 'number', field, min: 2, max: 2, sign: 'never', reserved: 0 }
      : invalid();

const NUMBER_LETTERS: Record<string, Field> = { d: 'day', H: 'hour', k: 'clockHour', K: 'hour12', h: 'clockHour12', m: 'minute', s: 'second' };

function letterPart(letter: string, count: number): Part {
  const field = NUMBER_LETTERS[letter];
  if (field) return number(field, count);
  switch (letter) {
    case 'y':
      if (count === 2) return { ...number('year', 2), isShortYear: true };
      return { kind: 'number', field: 'year', min: count, max: 19, sign: count < 4 ? 'normal' : 'exceeds', reserved: 0 };
    case 'M':
    case 'L':
      if (count > 4) return invalid();
      return count < 3 ? number('month', count) : names('month', count === 3 ? MONTHS.map((name) => name.slice(0, 3)) : MONTHS, 1);
    case 'D':
      return count === 1 ? number('dayOfYear', 1) : count <= 3 ? { kind: 'number', field: 'dayOfYear', min: count, max: 3, sign: 'never', reserved: 0 } : invalid();
    case 'S':
      return count <= 9 ? { kind: 'number', field: 'nano', min: 1, max: count, sign: 'never', reserved: 0, isFraction: true } : invalid();
    case 'a':
      return count === 1 ? names('half', ['AM', 'PM']) : invalid();
    case 'G':
      return count > 4 ? invalid() : names('era', count === 4 ? ['Before Christ', 'Anno Domini'] : ['BC', 'AD']);
    case 'V':
      return count === 2 ? zone(false) : invalid();
    case 'z':
      return count <= 4 ? zone(true) : invalid();
    case 'O':
      return count === 1 || count === 4 ? localizedOffset(count === 4) : invalid();
    case 'Z':
      if (count === 4) return localizedOffset(true);
      return count < 4 ? offset(OFFSET_SHAPES[1]!, '+0000') : count === 5 ? offset(OFFSET_SHAPES[4]!, 'Z') : invalid();
    case 'X':
    case 'x':
      return OFFSET_SHAPES[count - 1] ? offset(OFFSET_SHAPES[count - 1]!, letter === 'X' ? 'Z' : ['+00', '+0000', '+00:00', '+0000', '+00:00'][count - 1]!) : invalid();
    default:
      return invalid();
  }
}

/** I pezzi di un formato: testi tra apici, lettere ripetute, altri caratteri. */
export const PATTERN_TOKENS = /'(?:[^']|'')*'?|([A-Za-z])\1*|[\s\S]/g;

/** Il testo fisso scritto con un pezzo che non è una lettera; null se manca l'apice finale. */
export function literalText(token: string): string | null {
  if (token[0] !== "'") return token;
  if (token.length === 1 || !token.endsWith("'")) return null;
  return token === "''" ? "'" : token.slice(1, -1).replaceAll("''", "'");
}

/** Le parti di un formato di Java. I numeri attaccati, come in yyyyMMdd, si dividono le cifre. */
function parsePattern(pattern: string): Part[] {
  const root: Part[] = [];
  const open: Part[][] = [root];
  /** Il numero di larghezza variabile che deve lasciare cifre a quelli dopo. */
  let first: NumberPart | null = null;
  for (const [token] of pattern.matchAll(PATTERN_TOKENS)) {
    const parts = open.at(-1)!;
    if (/^[A-Za-z]/.test(token)) {
      const part = letterPart(token[0]!, token.length);
      parts.push(part);
      if (part.kind !== 'number') first = null;
      else if (first && part.sign === 'never' && part.min === part.max) first.reserved += part.max;
      else first = part;
      continue;
    }
    first = null;
    if (token === '[') {
      const inside: Part[] = [];
      parts.push({ kind: 'optional', parts: inside });
      open.push(inside);
    } else if (token === ']') {
      if (open.length === 1) invalid();
      open.pop();
    } else if (/^[{}#]$/.test(token)) invalid();
    else parts.push(literal(literalText(token) ?? invalid()));
  }
  return root;
}

const inRange = (value: number | undefined, min: number, max: number) => value === undefined || (value >= min && value <= max);

function resolveDate(parsed: Parsed): number | null {
  const { era, month, day, dayOfYear } = parsed;
  if (era === 0) throw new Error('Le date prima dell’anno 1 non sono supportate.');
  if (parsed.year !== undefined && dayOfYear !== undefined && (month === undefined || day === undefined)) {
    const start = dayStart(parsed.year, 1, 1);
    if (start === null || dayOfYear < 1) return null;
    const date = new Date(start + (dayOfYear - 1) * 86_400_000);
    const matches = date.getUTCFullYear() === parsed.year && (month ?? date.getUTCMonth() + 1) === date.getUTCMonth() + 1 && (day ?? date.getUTCDate()) === date.getUTCDate();
    return matches ? date.getTime() : null;
  }
  const time = dayStart(parsed.year ?? 1970, month ?? 1, day ?? 1);
  if (time !== null && parsed.year !== undefined && dayOfYear !== undefined && dayStart(parsed.year, 1, 1)! + (dayOfYear - 1) * 86_400_000 !== time) return null;
  return time;
}

/** I millisecondi dall'inizio del giorno. */
function resolveTime(parsed: Parsed): number | null {
  const { hour, clockHour, hour12, clockHour12, half, minute = 0, second = 0 } = parsed;
  if (!inRange(hour, 0, 23) || !inRange(clockHour, 1, 24) || !inRange(hour12, 0, 11) || !inRange(clockHour12, 1, 12)) return null;
  if (!inRange(minute, 0, 59) || !inRange(second, 0, 59)) return null;
  const short = [hour12, clockHour12 === undefined ? undefined : clockHour12 % 12].filter((value) => value !== undefined);
  const long = [hour, clockHour === undefined ? undefined : clockHour % 24].filter((value) => value !== undefined);
  if (new Set(short).size > 1) return null;
  if (half !== undefined && short.length > 0) long.push(short[0]! + half * 12);
  if (new Set(long).size > 1) return null;
  const hours = long[0] ?? short[0] ?? (half ?? 0) * 12;
  if (long.length > 0 && ((short.length > 0 && hours % 12 !== short[0]) || (half !== undefined && Math.floor(hours / 12) !== half))) return null;
  return ((hours * 60 + minute) * 60 + second) * 1000;
}

/** Java non ammette scarti oltre le 18 ore, ma se ne accorge solo quando servono. */
const MAX_OFFSET = 18 * 3_600_000;

const hasZone = ({ zone, offset }: Parsed) => zone !== undefined || (offset !== undefined && Math.abs(offset) <= MAX_OFFSET);

const isWholeDate = ({ year, month, day, dayOfYear }: Parsed) => year !== undefined && ((month !== undefined && day !== undefined) || dayOfYear !== undefined);

const hasHour = ({ hour, clockHour, hour12, clockHour12, half }: Parsed) =>
  hour !== undefined || clockHour !== undefined || (half !== undefined && (hour12 !== undefined || clockHour12 !== undefined));

export interface DatePattern {
  /** Una data; null se il testo non segue il formato. */
  date: (text: string) => string | null;
  /** Un istante in UTC. Senza fusi ammessi, un testo che ne ha uno non va bene. */
  timestamp: (text: string, allowZone: boolean) => string | null;
  /** Il testo segue il formato, che però contiene un fuso. */
  hasZone: (text: string) => boolean;
  /** Se Spark 2 avrebbe letto il testo. */
  wasAccepted: (text: string, maxYear: number) => boolean;
}

/** Lettere che Spark 3 rifiuta: settimane, giorni della settimana e altre che in Java hanno cambiato significato. */
const FORBIDDEN = /[YWwuecABnNpEFqQ]|G{5}|M{5}|L{5}|y{7}/;

const patterns = new Map<string, DatePattern>();

/** Un formato di Java per le date, come dd/MM/yyyy, con le regole di Spark per la lettura. */
export function datePattern(pattern: string): DatePattern {
  let found = patterns.get(pattern);
  if (!found) patterns.set(pattern, (found = compile(pattern)));
  return found;
}

function compile(pattern: string): DatePattern {
  const wasAccepted = legacyPattern(pattern);
  const forbidden = FORBIDDEN.exec(pattern.replace(/'[^']*'?/g, ' '))?.[0];
  let parts: Part[] | null = null;
  try {
    if (!forbidden) parts = parsePattern(pattern);
  } catch (error) {
    if (!(error instanceof InvalidPattern)) throw error;
  }
  if (!parts) {
    // Spark avvisa solo se il formato una volta era valido; altrimenti ogni data diventa NULL.
    const refuse = () => {
      if (!wasAccepted) return null;
      const hint = forbidden === 'Y' ? ' Per l’anno usa yyyy.' : '';
      throw new Error(`[INCONSISTENT_BEHAVIOR_CROSS_VERSION.DATETIME_PATTERN_RECOGNITION] Il formato '${pattern}' valeva in Spark 2, ma Spark 3 e 4 non lo accettano per leggere le date${forbidden ? `: contiene ${forbidden}` : ''}.${hint}`);
    };
    return { date: refuse, timestamp: (_, allowZone) => (allowZone ? refuse() : null), hasZone: () => false, wasAccepted: () => false };
  }
  const layout = parts;
  const parse = (text: string): Parsed | null => {
    const parsed: Parsed = {};
    return readParts(layout, text, 0, parsed) === text.length ? parsed : null;
  };
  const resolve = (text: string) => {
    const parsed = parse(text);
    const date = parsed && resolveDate(parsed);
    const time = parsed && resolveTime(parsed);
    return parsed === null || date === null || time === null ? null : { parsed, date, time };
  };
  return {
    wasAccepted: wasAccepted ?? (() => false),
    hasZone: (text) => {
      const parsed = parse(text);
      if (!parsed || !hasZone(parsed) || resolveTime(parsed) === null) return false;
      return !isWholeDate(parsed) || resolveDate(parsed) !== null;
    },
    date: (text) => {
      const found = resolve(text);
      if (!found) return null;
      const { parsed, date } = found;
      return Math.abs(parsed.offset ?? 0) > MAX_OFFSET && isWholeDate(parsed) && hasHour(parsed) ? null : dateText(date);
    },
    timestamp: (text, allowZone) => {
      const found = resolve(text);
      if (!found) return null;
      const { parsed, date, time } = found;
      if (hasZone(parsed) && !allowZone) return null;
      if (Math.abs(parsed.offset ?? 0) > MAX_OFFSET) return null;
      const local = date + time;
      const shift = parsed.zone === undefined ? (parsed.offset ?? 0) : zoneOffset(parsed.zone, local)!;
      return timestampText(BigInt(local - shift) * 1000n + BigInt(Math.floor((parsed.nano ?? 0) / 1000)));
    },
  };
}
