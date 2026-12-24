const DAY = 86_400_000;

/** Un giorno del calendario in millisecondi dal 1970, oppure null se non esiste. */
export function dayStart(year: number, month: number, day: number): number | null {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null;
}

export function dateText(time: number): string {
  const date = new Date(time);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1) throw new Error('Le date prima dell’anno 1 o dopo il 275760 non sono supportate.');
  return date.toISOString().split('T')[0]!.replace(/^\+0*/, '');
}

const DATE = /^([+-]?\d{4,6})(?:-(\d{1,2})(?:-(\d{1,2})(?:[ T].*)?)?)?$/s;
const TIMESTAMP = /^([+-]?\d{4,6})(?:-(\d{1,2})(?:-(\d{1,2})(?:[ T](\d.*))?)?)?$/s;
const TIME = /^(\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:\.(\d*))?(.*))?)?$/s;

/** Una data come la accetta Spark: 2026, 2026-1, 2026-01-31, anche seguita da un'ora che non conta. */
export function parseSparkDate(text: string): string | null {
  const [, year, month = '1', day = '1'] = DATE.exec(text.trim()) ?? [];
  const time = year === undefined ? null : dayStart(Number(year), Number(month), Number(day));
  return time === null ? null : dateText(time);
}

/** Una data scritta come numero di giorni dal 1970: un'eredità delle prime versioni che Spark legge ancora. */
export function parseSparkDays(text: string): string | null {
  return /^[+-]?\d+$/.test(text) && Math.abs(Number(text)) < 2 ** 31 ? dateText(Number(text) * DAY) : null;
}

/** Un istante come lo accetta Spark, riportato a UTC. Solo l'ora vuol dire oggi. */
export function parseSparkTimestamp(text: string, today = Date.now()): string | null {
  const trimmed = text.trim();
  const onlyTime = /^T?(\d{1,2}:.*)$/s.exec(trimmed)?.[1];
  if (onlyTime === undefined) return parseLocal(trimmed, true);
  return parseLocal(`${dateText(today)} ${onlyTime}`, true);
}

/** Come parseSparkTimestamp, ma senza fuso: serve la data, e un fuso è un errore. */
export const parseSparkLocalTimestamp = (text: string): string | null => parseLocal(text.trim(), false);

export const secondsToTimestamp = (seconds: bigint): string => timestampText(seconds * 1_000_000n);

function parseLocal(text: string, allowZone: boolean): string | null {
  const [, year, month = '1', day = '1', clock = '0'] = TIMESTAMP.exec(text) ?? [];
  const [, hours, minutes = '0', seconds = '0', fraction = '', zone = ''] = TIME.exec(clock) ?? [];
  if (year === undefined || hours === undefined) return null;
  const date = dayStart(Number(year), Number(month), Number(day));
  if (date === null || Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
  const local = date + ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000;
  const offset = zone === '' ? 0 : allowZone ? zoneOffset(zone.trim(), local) : null;
  return offset === null ? null : timestampText(BigInt(local - offset) * 1000n + BigInt(fraction.slice(0, 6).padEnd(6, '0')));
}

/** Le sigle che Java conosce e il browser no, o che per il browser valgono altro. */
const SHORT_ZONES: Record<string, string> = {
  CST: 'America/Chicago',
  CTT: 'Asia/Shanghai',
  IST: 'Asia/Kolkata',
  JST: 'Asia/Tokyo',
  PST: 'America/Los_Angeles',
};

/** I millisecondi di anticipo su UTC di Z, UTC, GMT+1, +01:00, Europe/Rome…; null se il fuso non esiste. */
export function zoneOffset(zone: string, local: number): number | null {
  if (/^(Z|UTC|GMT|UT)?$/.test(zone)) return 0;
  const [, sign, hours, minutes = '0', seconds = '0'] = /^(?:UTC|GMT|UT)?([+-])(\d{1,2})(?::?(\d{1,2})(?::?(\d{2}))?)?$/.exec(zone) ?? [];
  if (hours !== undefined) {
    if (Number(minutes) > 59 || Number(seconds) > 59) return null;
    const offset = (Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds);
    if (offset > 18 * 3600) return null;
    return (sign === '-' ? -offset : offset) * 1000;
  }
  if (!/^[A-Z]/.test(zone)) return null;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: SHORT_ZONES[zone] ?? zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    const offsetAt = (time: number) => {
      const part = Object.fromEntries(format.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
      return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second) - time;
    };
    // L'ora locale non dice da sola lo scarto: si stima quello di prima e si corregge. Nelle ore saltate vale quello di prima, come in Java.
    const before = offsetAt(local - DAY);
    const after = offsetAt(local + DAY);
    return offsetAt(local - before) === before || offsetAt(local - after) !== after ? before : after;
  } catch {
    return null;
  }
}

export function timestampText(micros: bigint): string {
  const fraction = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n;
  const time = Number((micros - fraction) / 1000n);
  const date = dateText(time);
  const clock = new Date(time).toISOString().split('T')[1]!.slice(0, 8);
  return `${date} ${clock}${fraction ? `.${String(fraction).padStart(6, '0').replace(/0+$/, '')}` : ''}`;
}
