import { DAYS, MONTHS } from './date-names';

/** Avanza nel testo da una posizione; -1 se il testo non va bene. */
type Step = (text: string, at: number) => number;

const matching = (pattern: RegExp): Step => (text, at) => {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : -1;
};

const oneOf = (names: readonly string[]) => matching(new RegExp(`(?:${names.flatMap((name) => [name, name.slice(0, 3)]).join('|')})`, 'iy'));

const OFFSETS = [/(?:Z|[+-]\d\d)/y, /(?:Z|[+-]\d{4})/y, /(?:Z|[+-]\d\d:\d\d)/y];
/** Qui valevano le sigle, non i nomi come Europe/Rome. */
const ZONE = /(?:[+-]\d{4}|GMT[+-]\d{1,2}:\d{2}|UTC|GMT|[ECMP][SD]T|CES?T|EES?T|WES?T|BST|JST|IST)/iy;

function letterStep(letter: string, count: number): Step | 'number' | null {
  if ('yYDdFHhKkmsSuwW'.includes(letter)) return 'number';
  switch (letter) {
    case 'M':
    case 'L':
      return count > 2 ? oneOf(MONTHS) : 'number';
    case 'E':
      return oneOf(DAYS);
    case 'a':
      return matching(/[AP]M/iy);
    case 'G':
      return matching(/(?:AD|BC|Anno Domini|Before Christ)/iy);
    case 'X':
      return OFFSETS[count - 1] ? matching(OFFSETS[count - 1]!) : null;
    case 'Z':
      return matching(count === 2 ? OFFSETS[2]! : ZONE);
    case 'z':
      return matching(ZONE);
    default:
      return null;
  }
}

/** Numeri: si fermano alla larghezza indicata solo se subito dopo ce n'è un altro. I valori fuori scala vanno bene. */
const numberStep = (width: number): Step => (text, at) => {
  let start = at;
  if (width === 0) while (/\s/.test(text[start] ?? '')) start += 1;
  let end = start;
  while (/\d/.test(text[end] ?? '') && (width === 0 || end < at + width)) end += 1;
  return end === start || Number(text.slice(start, end)) >= 2 ** 31 ? -1 : end;
};

/** `maxYear`: oltre, Spark 2 non riusciva a rappresentare un istante. */
type LegacyPattern = (text: string, maxYear: number) => boolean;

/**
 * Dice se la libreria di date di Spark 2 (FastDateFormat) avrebbe letto un testo: accettava il 30 febbraio
 * e ignorava quello che resta in fondo. Dà null se il formato non è valido nemmeno lì.
 */
export function legacyPattern(pattern: string): LegacyPattern | null {
  const parts: { step: Step | 'number'; width: number; isYear: boolean }[] = [];
  for (const [token] of pattern.matchAll(/'(?:[^']|'')*'?|([A-Za-z])\1*|[^A-Za-z']+/g)) {
    if (/^[A-Za-z]/.test(token)) {
      const step = letterStep(token[0]!, token.length);
      if (step === null) return null;
      parts.push({ step, width: token.length, isYear: token.startsWith('y') });
      continue;
    }
    if (token[0] === "'" && token.length > 1 && !token.endsWith("'")) return null;
    const literal = token === "''" ? "'" : token[0] === "'" ? token.slice(1, -1).replaceAll("''", "'") : token;
    parts.push({ step: (text, at) => (text.startsWith(literal, at) ? at + literal.length : -1), width: 0, isYear: false });
  }
  const steps = parts.map(({ step, width, isYear }, i) => ({ isYear, step: step === 'number' ? numberStep(parts[i + 1]?.step === 'number' ? width : 0) : step }));
  return (text, maxYear) => {
    let at = 0;
    for (const { step, isYear } of steps) {
      const start = at;
      at = step(text, at);
      if (at < 0 || (isYear && Number(text.slice(start, at)) > maxYear)) return false;
    }
    return true;
  };
}
