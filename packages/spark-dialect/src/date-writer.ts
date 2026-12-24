import { DAYS, MONTHS } from './date-names';
import { PATTERN_TOKENS, literalText } from './date-pattern';

/** Una data con l'ora, se c'è: `nanos` sono i miliardesimi di secondo. Gli istanti sono in UTC. */
export interface Moment {
  date: Date;
  nanos: number | null;
}

/** Dà null se manca quello che serve, per esempio l'ora in una data. */
type Write = (moment: Moment) => string | null;

/** Lettere e lunghezze che Spark non accetta nemmeno per scrivere. */
const FORBIDDEN = /[YWwuecABnNp]|G{5}|M{5}|L{5}|E{5}|Q{5}|q{5}|y{7}/;

const QUARTERS = ['1st quarter', '2nd quarter', '3rd quarter', '4th quarter'];

function invalid(pattern: string): never {
  const hint = /Y/.test(pattern) ? ' Per l’anno usa yyyy.' : '';
  throw new Error(`[INVALID_DATETIME_PATTERN] Il formato '${pattern}' non è valido per scrivere date e orari.${hint}`);
}

const ofDate = (write: (date: Date) => string): Write => ({ date }) => write(date);
const ofTime = (write: (moment: { date: Date; nanos: number }) => string): Write => ({ date, nanos }) => (nanos === null ? null : write({ date, nanos }));

const ZERO_OFFSETS = ['+00', '+0000', '+00:00', '+0000', '+00:00'];

function letterWriter(letter: string, count: number): Write | null {
  const pad = (value: number) => String(value).padStart(count, '0');
  const upTo = (max: number, write: Write) => (count <= max ? write : null);
  switch (letter) {
    case 'y':
      return ofDate((date) => {
        const year = date.getUTCFullYear();
        if (count === 2) return String(year % 100).padStart(2, '0');
        return `${count >= 4 && String(year).length > count ? '+' : ''}${pad(year)}`;
      });
    case 'M':
    case 'L':
      return ofDate((date) => {
        const name = MONTHS[date.getUTCMonth()]!;
        return count < 3 ? pad(date.getUTCMonth() + 1) : count === 3 ? name.slice(0, 3) : name;
      });
    case 'Q':
    case 'q':
      return ofDate((date) => {
        const quarter = Math.floor(date.getUTCMonth() / 3);
        return count < 3 ? pad(quarter + 1) : count === 3 ? `Q${quarter + 1}` : QUARTERS[quarter]!;
      });
    case 'd':
      return upTo(2, ofDate((date) => pad(date.getUTCDate())));
    case 'D':
      return upTo(3, ofDate((date) => pad(dayOfYear(date))));
    case 'E':
      return ofDate((date) => (count === 4 ? DAYS[date.getUTCDay()]! : DAYS[date.getUTCDay()]!.slice(0, 3)));
    case 'F':
      return upTo(1, ofDate((date) => String(Math.ceil(date.getUTCDate() / 7))));
    case 'G':
      return ofDate(() => (count === 4 ? 'Anno Domini' : 'AD'));
    case 'H':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCHours())));
    case 'k':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCHours() || 24)));
    case 'K':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCHours() % 12)));
    case 'h':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCHours() % 12 || 12)));
    case 'a':
      return upTo(1, ofTime(({ date }) => (date.getUTCHours() < 12 ? 'AM' : 'PM')));
    case 'm':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCMinutes())));
    case 's':
      return upTo(2, ofTime(({ date }) => pad(date.getUTCSeconds())));
    case 'S':
      return upTo(9, ofTime(({ nanos }) => String(nanos).padStart(9, '0').slice(0, count)));
    // La sessione è sempre in UTC.
    case 'X':
      return upTo(5, ofTime(() => 'Z'));
    case 'x':
      return upTo(5, ofTime(() => ZERO_OFFSETS[count - 1]!));
    case 'Z':
      return upTo(5, ofTime(() => (count < 4 ? '+0000' : count === 4 ? 'GMT' : 'Z')));
    case 'O':
      return count === 1 || count === 4 ? ofTime(() => 'GMT') : null;
    case 'V':
      return count === 2 ? ofTime(() => 'UTC') : null;
    case 'z':
      return upTo(4, ofTime(() => (count === 4 ? 'Coordinated Universal Time' : 'UTC')));
    default:
      return null;
  }
}

function dayOfYear(date: Date): number {
  const start = new Date(date);
  start.setUTCMonth(0, 1);
  return Math.round((date.getTime() - start.getTime()) / 86_400_000) + 1;
}

/** Scrive tutte le parti; null se in una manca qualcosa. */
const sequence = (parts: readonly Write[]): Write => (moment) => {
  let text = '';
  for (const part of parts) {
    const next = part(moment);
    if (next === null) return null;
    text += next;
  }
  return text;
};

export type DateWriter = (moment: Moment) => string;

/** Scrive le date in un formato di Java, come dd/MM/yyyy, con le regole di Spark. */
export function dateWriter(pattern: string): DateWriter {
  if (FORBIDDEN.test(pattern.replace(/'[^']*'?/g, ' '))) invalid(pattern);
  const root: Write[] = [];
  const open: Write[][] = [root];
  for (const [token] of pattern.matchAll(PATTERN_TOKENS)) {
    const parts = open.at(-1)!;
    if (/^[A-Za-z]/.test(token)) parts.push(letterWriter(token[0]!, token.length) ?? invalid(pattern));
    else if (token === '[') {
      const inside: Write[] = [];
      const write = sequence(inside);
      parts.push((moment) => write(moment) ?? '');
      open.push(inside);
    } else if (token === ']') {
      if (open.length === 1) invalid(pattern);
      open.pop();
    } else if (/^[{}#]$/.test(token)) invalid(pattern);
    else {
      const text = literalText(token) ?? invalid(pattern);
      parts.push(() => text);
    }
  }
  const write = sequence(root);
  return (moment) => {
    const text = write(moment);
    if (text === null) throw new Error(`Il formato '${pattern}' chiede l'ora o il fuso, che una data non ha.`);
    return text;
  };
}
