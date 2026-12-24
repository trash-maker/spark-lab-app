// Pyodide carica i suoi file a runtime da una cartella: li copia da node_modules in public/.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = dirname(createRequire(import.meta.url).resolve('pyodide/package.json'));
const target = join(dirname(fileURLToPath(import.meta.url)), '../public/pyodide');

mkdirSync(target, { recursive: true });
for (const file of ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  copyFileSync(join(source, file), join(target, file));
}
