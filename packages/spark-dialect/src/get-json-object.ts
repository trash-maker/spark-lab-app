/*
 * get_json_object di Spark. Legge il JSON un elemento alla volta, come Spark: quello che viene dopo il punto in cui
 * la ricerca si ferma non conta, nemmeno se è scritto male.
 */

import { copy, JsonError, Reader } from './json-reader';

type Step = { kind: 'key' | 'subscript' | 'wildcard' } | { kind: 'name'; name: string } | { kind: 'index'; index: number };

const KEY: Step = { kind: 'key' };
const SUBSCRIPT: Step = { kind: 'subscript' };
const WILDCARD: Step = { kind: 'wildcard' };

/** Spark salta gli spazi (solo quelli ASCII) prima di un nome, ma non dopo. */
const PATTERNS = {
  wildcard: /[ \t-\r]*(?:\.\*|\['\*'\])/y,
  name: /\.[ \t-\r]*([^.[ \t-\r][^.[]*)/y,
  quotedName: /[ \t-\r]*\['[ \t-\r]*([^' \t-\r][^']*)'\]/y,
  everyItem: /\[\*\]/y,
  item: /\[[ \t-\r]*(\d+)\]/y,
};

/** I passi di un percorso come $.a['b'][0][*], oppure null se Spark non lo riconosce. */
function parsePath(path: string): Step[] | null {
  if (!path.startsWith('$')) return null;
  const steps: Step[] = [];
  let at = 1;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(path);
    if (match) at = pattern.lastIndex;
    return match;
  };
  while (at < path.length) {
    if (take(PATTERNS.wildcard)) {
      // Senza il passo "key" davanti, Spark non trova mai niente: succede davvero.
      steps.push(WILDCARD);
      continue;
    }
    const name = take(PATTERNS.name) ?? take(PATTERNS.quotedName);
    if (name) {
      steps.push(KEY, { kind: 'name', name: name[1]! });
      continue;
    }
    if (take(PATTERNS.everyItem)) {
      steps.push(SUBSCRIPT, WILDCARD);
      continue;
    }
    const index = take(PATTERNS.item);
    if (index) {
      steps.push(SUBSCRIPT, { kind: 'index', index: Number(index[1]) });
      continue;
    }
    return /^[ \t-\r]*$/.test(path.slice(at)) ? steps : null;
  }
  return steps;
}

/** Scrive i risultati mettendo le virgole negli array e uno spazio tra i valori fuori. */
class Writer {
  text = '';
  private readonly counts = [0];

  /** `escapeAll`: i caratteri oltre U+FFFF, come le emoji, diventano due \uXXXX. */
  constructor(readonly escapeAll: boolean) {}

  value(text: string): void {
    this.separate();
    this.text += text;
  }

  raw(text: string): void {
    this.text += text;
  }

  startArray(): void {
    this.separate();
    this.text += '[';
    this.counts.push(0);
  }

  endArray(): void {
    this.text += ']';
    this.counts.pop();
  }

  private separate(): void {
    const last = this.counts.length - 1;
    if (this.counts[last]! > 0) this.text += last === 0 ? ' ' : ',';
    this.counts[last]! += 1;
  }
}

/** Come scrivere un testo trovato: da solo va senza virgolette, dentro un array con. */
type Style = 'raw' | 'quoted' | 'flat';

/** Le regole di Spark (ereditate da Hive), nello stesso ordine. Dice se ha trovato qualcosa. */
function search(reader: Reader, writer: Writer, style: Style, path: readonly Step[]): boolean {
  const token = reader.current;
  const kind = token?.kind;
  const [first, second, third, fourth] = path;

  if (!first) {
    if (token?.kind === 'string' && style === 'raw') {
      writer.raw(reader.textValue());
      return true;
    }
    if (kind === '[' && style === 'flat') return searchItems(reader, writer, style, path) > 0;
    writer.value(copy(reader, writer.escapeAll));
    return true;
  }

  if (kind === '{' && first.kind === 'key') {
    let isFound = false;
    while (reader.nextUntil('}')) {
      if (isFound) reader.skipChildren();
      else isFound = search(reader, writer, style, path.slice(1));
    }
    return isFound;
  }

  if (kind === '[' && first.kind === 'subscript' && second?.kind === 'wildcard') {
    const isDouble = third?.kind === 'subscript' && fourth?.kind === 'wildcard';
    if (isDouble || style === 'quoted') {
      writer.startArray();
      const found = isDouble ? searchItems(reader, writer, 'flat', path.slice(4)) : searchItems(reader, writer, 'quoted', path.slice(2));
      writer.endArray();
      return found > 0;
    }
    // Un solo risultato resta senza parentesi quadre. Spark qui passa da un testo intermedio, che lascia le emoji come sono.
    const items = new Writer(false);
    items.startArray();
    const found = searchItems(reader, items, style === 'raw' ? 'quoted' : 'flat', path.slice(2));
    items.endArray();
    if (found > 1) writer.value(items.text);
    else if (found === 1) writer.value(items.text.slice(1, -1));
    return found > 0;
  }

  if (kind === '[' && first.kind === 'subscript' && second?.kind === 'index') {
    reader.next();
    for (let left = second.index; left > 0 && reader.current!.kind !== ']'; left--) {
      reader.skipChildren();
      reader.next();
    }
    if (reader.current!.kind === ']') return false;
    const isMany = third?.kind === 'subscript' && fourth?.kind === 'wildcard';
    const isFound = search(reader, writer, isMany ? 'quoted' : style, path.slice(2));
    while (reader.nextUntil(']')) reader.skipChildren();
    return isFound;
  }

  if (token?.kind === 'field' && first.kind === 'name' && token.name === first.name) {
    const value = reader.next()!;
    return !(value.kind === 'literal' && value.text === 'null') && search(reader, writer, style, path.slice(1));
  }

  reader.skipChildren();
  return false;
}

/** Cerca in ogni elemento dell'array e conta quelli in cui ha trovato qualcosa. */
function searchItems(reader: Reader, writer: Writer, style: Style, path: readonly Step[]): number {
  let found = 0;
  while (reader.nextUntil(']')) if (search(reader, writer, style, path)) found += 1;
  return found;
}

/** Il percorso è quasi sempre lo stesso per tutte le righe. */
let lastPath: { text: string; steps: Step[] | null } | null = null;

export function getJsonObject(json: string, path: string): string | null {
  if (lastPath?.text !== path) lastPath = { text: path, steps: parsePath(path) };
  if (!lastPath.steps) return null;
  try {
    // Mezza emoji da sola non è un testo valido: Spark dà null.
    const writer = new Writer(true);
    return search(new Reader(json, { controlCharacters: true }), writer, 'raw', lastPath.steps) && !/\p{Surrogate}/u.test(writer.text) ? writer.text : null;
  } catch (error) {
    if (error instanceof JsonError) return null;
    throw error;
  }
}
