/** Un tipo di DuckDB come lo scrive typeof(). */
export type EngineType =
  | { kind: 'simple'; name: string }
  | { kind: 'list'; element: EngineType }
  | { kind: 'map'; key: EngineType; value: EngineType }
  | { kind: 'struct'; fields: { name: string; type: EngineType }[] };

const types = new Map<string, EngineType>();

export function engineType(text: string): EngineType {
  let found = types.get(text);
  if (!found) types.set(text, (found = new TypeReader(text).read()));
  return found;
}

class TypeReader {
  private at = 0;

  constructor(private readonly text: string) {}

  read(): EngineType {
    let type = this.base();
    while (this.skip('[]')) type = { kind: 'list', element: type };
    return type;
  }

  private base(): EngineType {
    if (this.skip('STRUCT(')) {
      const fields = [];
      do {
        const name = this.name();
        this.skip(' ');
        fields.push({ name, type: this.read() });
      } while (this.skip(', '));
      this.skip(')');
      return { kind: 'struct', fields };
    }
    if (this.skip('MAP(')) {
      const key = this.read();
      this.skip(', ');
      const value = this.read();
      this.skip(')');
      return { kind: 'map', key, value };
    }
    // "NULL" tra virgolette, DECIMAL(9,2), TIMESTAMP WITH TIME ZONE.
    return { kind: 'simple', name: this.match(/"NULL"|\w+(?: \w+)*(?:\([^)]*\))?/y) };
  }

  private name(): string {
    const name = this.match(/"(?:[^"]|"")*"|[^\s"]+/y);
    return name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name;
  }

  private skip(part: string): boolean {
    if (!this.text.startsWith(part, this.at)) return false;
    this.at += part.length;
    return true;
  }

  private match(pattern: RegExp): string {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (found === undefined) throw new Error(`Il tipo ${this.text} non è ancora supportato.`);
    this.at += found.length;
    return found;
  }
}
