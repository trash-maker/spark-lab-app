import tables from './code-pages.json';

const TABLES: Readonly<Record<string, string>> = tables;

/** Code page EBCDIC a un byte, con i nomi usati da Cobrix. */
export const CODE_PAGE_NAMES: readonly string[] = Object.keys(TABLES);

const SPACE = 0x40;

export interface CodePage {
  decode: (bytes: Uint8Array) => string;
  /** I byte del testo, o il primo carattere che questa code page non ha. */
  encode: (text: string) => Uint8Array | { missing: string };
}

const pages = new Map<string, CodePage>();

export function getCodePage(name: string): CodePage {
  const known = pages.get(name);
  if (known) return known;
  const table = TABLES[name];
  if (!table) throw new Error(`Code page sconosciuta: ${name}`);
  const reverse = new Map<string, number>();
  // Lo stesso carattere può comparire più volte: vale la prima, tranne lo spazio che è sempre 0x40.
  [...table].forEach((char, code) => !reverse.has(char) && reverse.set(char, code));
  reverse.set(' ', SPACE);
  const page: CodePage = {
    decode: (bytes) => {
      let text = '';
      for (const byte of bytes) text += table[byte];
      return text;
    },
    encode: (text) => {
      const bytes: number[] = [];
      for (const char of text) {
        const code = reverse.get(char);
        if (code === undefined) return { missing: char };
        bytes.push(code);
      }
      return Uint8Array.from(bytes);
    },
  };
  pages.set(name, page);
  return page;
}
