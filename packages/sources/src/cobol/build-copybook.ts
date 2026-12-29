/** Un campo del tracciato da scrivere, scelto da una tabella invece che in COBOL. */
export interface LayoutField {
  id: number;
  name: string;
  /** `choice` è un blocco di alternative (REDEFINES): i suoi campi sono le versioni, che a loro volta contengono campi. */
  kind: 'number' | 'text' | 'packed' | 'binary' | 'list' | 'choice' | 'version';
  /** Cifre in tutto, decimali compresi, oppure caratteri. */
  length: number;
  decimals: number;
  signed: boolean;
  /** Solo per le liste. */
  min: number;
  max: number;
  /** Il campo che conta gli elementi; null se sono sempre `max`. */
  counter: string | null;
  /** Solo per le alternative: l'id del campo che decide quale versione vale, null se nessuno. */
  decider: number | null;
  /** Solo per le versioni: i valori del campo che decide, separati da virgola. */
  when: string;
  fields: LayoutField[];
}

const MAX_NAME = 30;
const MAX_DIGITS = 18;
const LAST_COLUMN = 72;

/** Un nome come lo vuole COBOL: maiuscolo e con i trattini. */
export const cobolName = (name: string): string => name.trim().toUpperCase().replace(/[\s_]+/g, '-');

/** Cosa manca al tracciato prima di poterlo scrivere; null se va bene. */
export function checkLayout(fields: readonly LayoutField[]): string | null {
  if (fields.length === 0) return 'Aggiungi almeno un campo al tracciato.';
  const counters = new Set<string>();
  const all: string[] = [];
  const visit = (group: readonly LayoutField[], place: string): string | null => {
    const names = new Set<string>();
    const add = (written: string, what: string): string | null => {
      const name = cobolName(written);
      if (name === '') return `Manca il nome: ${what}.`;
      if (!/^[A-Z0-9]([A-Z0-9-]*[A-Z0-9])?$/.test(name) || !/[A-Z]/.test(name)) return `${name} non è un nome COBOL: usa lettere senza accento, cifre e trattini.`;
      if (name.length > MAX_NAME) return `${name} è troppo lungo: un nome COBOL ha al massimo ${MAX_NAME} caratteri.`;
      if (names.has(name)) return `Ci sono due campi ${name}: dai nomi diversi.`;
      names.add(name);
      all.push(name);
      return null;
    };
    for (const [i, field] of group.entries()) {
      if (field.kind === 'choice') {
        if (field.fields.length < 2) return 'Le alternative hanno almeno due versioni: aggiungine una.';
        for (const [k, version] of field.fields.entries()) {
          const wrong = add(version.name, `versione ${k + 1} delle alternative`);
          if (wrong) return wrong;
          const name = cobolName(version.name);
          if (version.fields.length === 0) return `Aggiungi almeno un campo alla versione ${name}.`;
          const inside = visit(version.fields, ` della versione ${name}`);
          if (inside) return inside;
        }
        continue;
      }
      const list = field.kind === 'list';
      const counter = list && field.counter !== null ? cobolName(field.counter) : null;
      const problem = (counter === null ? null : add(field.counter!, `contatore del campo ${i + 1}${place}`)) ?? add(field.name, `campo ${i + 1}${place}`) ?? checkSize(field);
      if (problem) return problem;
      if (counter !== null) counters.add(counter);
      if (!list) continue;
      if (field.fields.length === 0) return `Aggiungi almeno un campo alla lista ${cobolName(field.name)}.`;
      const inside = visit(field.fields, ` della lista ${cobolName(field.name)}`);
      if (inside) return inside;
    }
    return null;
  };
  const problem = visit(fields, '');
  if (problem) return problem;
  // Il contatore si cerca per nome in tutto il record.
  const shared = [...counters].find((counter) => all.filter((name) => name === counter).length > 1);
  return shared ? `Il contatore ${shared} ha lo stesso nome di un altro campo: cambialo.` : null;
}

function checkSize(field: LayoutField): string | null {
  const name = cobolName(field.name);
  const isCount = (value: number, from: number) => Number.isInteger(value) && value >= from;
  if (field.kind === 'list') {
    if (!isCount(field.max, 1) || field.max > 99_999) return `${name}: il numero massimo di elementi va da 1 a 99999.`;
    return field.counter === null || (isCount(field.min, 0) && field.min <= field.max) ? null : `${name}: il minimo di elementi va da 0 a ${field.max}.`;
  }
  if (field.kind === 'text') return isCount(field.length, 1) && field.length < 100_000 ? null : `${name}: la lunghezza va da 1 a 99999.`;
  if (!isCount(field.length, 1) || field.length > MAX_DIGITS) return `${name}: un numero ha da 1 a ${MAX_DIGITS} cifre.`;
  return isCount(field.decimals, 0) && field.decimals <= field.length ? null : `${name}: i decimali fanno parte delle ${field.length} cifre, non possono essere di più.`;
}

function picture({ kind, length, decimals, signed }: LayoutField): string {
  if (kind === 'text') return `PIC X(${length})`;
  const whole = length - decimals;
  const part = (digits: number) => (digits <= 2 ? '9'.repeat(digits) : `9(${digits})`);
  const digits = `${signed ? 'S' : ''}${whole > 0 ? `9(${whole})` : ''}${decimals > 0 ? `V${part(decimals)}` : ''}`;
  return `PIC ${digits}${kind === 'packed' ? ' COMP-3' : kind === 'binary' ? ' COMP' : ''}`;
}

/** Il copybook di un tracciato che ha già passato `checkLayout`. */
export function buildCopybook(recordName: string, fields: readonly LayoutField[]): string {
  const record = cobolName(recordName).replace(/[^A-Z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_NAME).replace(/-+$/, '');
  const lines = [`       01  ${/[A-Z]/.test(record) ? record : `REC-${record}`.replace(/-+$/, '')}.`];
  const write = (group: readonly LayoutField[], level: number, indent: number) => {
    const counterOf = (field: LayoutField) => (field.kind === 'list' && field.counter !== null ? cobolName(field.counter) : '');
    const width = Math.max(...group.flatMap((field) => (field.kind === 'choice' ? field.fields : [field]).flatMap((other) => [cobolName(other.name).length, counterOf(other).length])));
    const start = indent + 4 + width + 2;
    const line = (name: string, clauses: string[]) => {
      let text = `${' '.repeat(indent)}${String(level).padStart(2, '0')}  ${name.padEnd(width)}  ${clauses[0]}`;
      const whole = [text, ...clauses.slice(1)].join(' ');
      if (whole.length + 1 <= LAST_COLUMN) return lines.push(`${whole}.`);
      // Oltre la colonna 72 il testo verrebbe ignorato: si va a capo.
      if (text.length + 1 > LAST_COLUMN) {
        lines.push(`${' '.repeat(indent)}${String(level).padStart(2, '0')}  ${name}`);
        text = `${' '.repeat(indent + 4)}${clauses[0]}`;
      }
      const rest = clauses.slice(1).join(' ');
      if (rest) lines.push(text, `${' '.repeat(Math.min(start, LAST_COLUMN - 1 - rest.length))}${rest}.`);
      else lines.push(`${text}.`);
      return undefined;
    };
    for (const field of group) {
      if (field.kind === 'choice') {
        const first = cobolName(field.fields[0]!.name);
        field.fields.forEach((version, i) => {
          if (i === 0) lines.push(`${' '.repeat(indent)}${String(level).padStart(2, '0')}  ${first}.`);
          else line(cobolName(version.name), [`REDEFINES ${first}`]);
          write(version.fields, level + 5, indent + 4);
        });
        continue;
      }
      const name = cobolName(field.name);
      if (field.kind !== 'list') {
        line(name, [picture(field)]);
        continue;
      }
      const counter = counterOf(field);
      if (counter === '') line(name, [`OCCURS ${field.max} TIMES`]);
      else {
        line(counter, [`PIC 9(${String(field.max).length})`]);
        line(name, [`OCCURS ${field.min} TO ${field.max} TIMES`, `DEPENDING ON ${counter}`]);
      }
      write(field.fields, level + 5, indent + 4);
    }
  };
  write(fields, 5, 11);
  return `${lines.join('\n')}\n`;
}
