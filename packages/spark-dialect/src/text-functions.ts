import { fromJsonText } from './from-json';
import { getJsonObject } from './get-json-object';
import { toJson } from './to-json';

type TextFunction = (...values: string[]) => string | null;

/** Funzioni di Spark scritte in JavaScript, perché DuckDB-WASM non ha un equivalente. Se un argomento è null il risultato è null. */
const TEXT_FUNCTIONS: Record<string, TextFunction> = {
  spark_from_json: fromJsonText,
  spark_get_json_object: getJsonObject,
  spark_write_json: toJson,
};

/** La parte del modulo WebAssembly che serve per leggere e scrivere la sua memoria. */
interface Memory {
  HEAPU8: Uint8Array;
  HEAPF64: Float64Array;
  _malloc: (bytes: number) => number;
  _free: (address: number) => void;
}

interface Runtime {
  _udfFunctions: Map<number, { func: (...values: string[]) => unknown }>;
  callScalarUDF: (memory: never, response: number, id: number, description: number, descriptionSize: number, buffers: number, buffersSize: number) => void;
}

interface Connection<Type> {
  createScalarFunction: (name: string, returns: Type, call: (...values: string[]) => void) => void;
}

interface Description {
  rows: number;
  args: { physicalType: string; validityBuffer?: number; dataBuffer: number; lengthBuffer: number }[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Una copia del runtime che sa restituire testi.
 * Quello di duckdb-wasm 1.32.0 dà a DuckDB la posizione di ogni testo dentro al suo blocco invece dell'indirizzo
 * in memoria, e i risultati arrivano vuoti. Accetta solo funzioni da testi a testo.
 */
export function withTextFunctions<R extends Runtime>(runtime: R): R {
  // DuckDB copia i testi appena la chiamata finisce: il blocco si libera a quella successiva.
  let previousTexts = 0;

  const callScalarUDF = (memory: Memory, response: number, id: number, description: number, descriptionSize: number, buffers: number) => {
    const respond = (status: number, address: number, size: number) => memory.HEAPF64.set([status, address, size], response / 8);
    try {
      const { func } = fixed._udfFunctions.get(id)!;
      const { rows, args } = JSON.parse(decoder.decode(memory.HEAPU8.subarray(description, description + descriptionSize))) as Description;
      const buffer = (index: number) => memory.HEAPF64[buffers / 8 + index]!;
      const columns = args.map(({ physicalType, validityBuffer, dataBuffer, lengthBuffer }) => {
        if (physicalType !== 'VARCHAR') throw new Error('gli argomenti devono essere testi: converti gli altri tipi con CAST(… AS STRING)');
        const validity = validityBuffer === undefined ? null : buffer(validityBuffer);
        const data = buffer(dataBuffer) / 8;
        const lengths = buffer(lengthBuffer) / 8;
        return (row: number): string | null => {
          if (validity !== null && !memory.HEAPU8[validity + row]) return null;
          const start = memory.HEAPF64[data + row]!;
          return decoder.decode(memory.HEAPU8.subarray(start, start + memory.HEAPF64[lengths + row]!));
        };
      });

      const results: (Uint8Array | null)[] = [];
      let size = 0;
      for (let row = 0; row < rows; row++) {
        const values = columns.map((read) => read(row));
        const result = values.includes(null) ? null : (func(...(values as string[])) as string | null);
        const bytes = result === null ? null : encoder.encode(result);
        results.push(bytes);
        size += bytes?.length ?? 0;
      }

      // Prima si riserva tutta la memoria: crescendo, le viste su quella vecchia non valgono più.
      if (previousTexts) memory._free(previousTexts);
      const texts = (previousTexts = memory._malloc(Math.max(size, 1)));
      const data = memory._malloc(rows * 8);
      const lengths = memory._malloc(rows * 8);
      const validity = memory._malloc(rows);
      const table = memory._malloc(3 * 8);
      let next = texts;
      results.forEach((bytes, row) => {
        memory.HEAPU8[validity + row] = bytes ? 1 : 0;
        memory.HEAPF64[data / 8 + row] = next;
        memory.HEAPF64[lengths / 8 + row] = bytes?.length ?? 0;
        if (bytes) memory.HEAPU8.set(bytes, next);
        next += bytes?.length ?? 0;
      });
      memory.HEAPF64.set([data, validity, lengths], table / 8);
      respond(0, table, 0);
    } catch (error) {
      const message = encoder.encode(error instanceof Error ? error.message : String(error));
      const address = memory._malloc(message.length);
      memory.HEAPU8.set(message, address);
      respond(1, address, message.length);
    }
  };

  const fixed: R = { ...runtime, _udfFunctions: new Map(), callScalarUDF };
  return fixed;
}

/** Da chiamare su una connessione aperta con il runtime di `withTextFunctions`. `text` è il tipo Utf8 di Arrow. */
export function registerTextFunctions<Type>(connection: Connection<Type>, text: Type): void {
  for (const [name, call] of Object.entries(TEXT_FUNCTIONS)) connection.createScalarFunction(name, text, call);
}
