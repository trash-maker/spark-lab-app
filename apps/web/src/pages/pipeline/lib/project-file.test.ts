import { strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { EXAMPLES } from './example';
import { readProject, writeProject } from './project-file';
import { sameContent, type SourceFile, type SourceFiles } from './source-files';
import { addRow } from './table-view';
import type { Workspace } from './workspace-store';

const byName = (...files: SourceFile[]): SourceFiles => Object.fromEntries(files.map((file) => [file.name, file]));
const work = (files: SourceFiles): Workspace => ({ sql: "SELECT 'è' AS x;\r\n", version: '4.3.0', ansi: false, files });
const manifest = (changes = {}) => strToU8(JSON.stringify({ format: 1, version: '3.5.3', ansi: true, files: [], ...changes }));

it.each(Object.entries(EXAMPLES))('l’esempio %s torna uguale', async (_, { sql, files }) => {
  const project = await readProject(await writeProject({ sql, files, version: '3.5.3', ansi: false }));
  expect({ ...project, files: Object.keys(project.files) }).toEqual({ sql, version: '3.5.3', ansi: false, files: Object.keys(files) });
  for (const [name, file] of Object.entries(files)) expect(sameContent(project.files[name]!, file), name).toBe(true);
});

it('le sorgenti restano del tipo e con il separatore che avevano', async () => {
  const files = byName(
    // Riconosciuti dal contenuto sarebbero altro.
    { kind: 'csv', name: 'dati è.txt', delimiter: '|', rows: [['a,b,c'], ['1,2,3'], ['x|"y"\n']] },
    { kind: 'text', name: 'a.csv', text: '\r\nuno;due' },
    { kind: 'copybook', name: 'vuoto.txt', text: '' },
    { kind: 'ebcdic', name: 'testo.txt', bytes: strToU8('ciao') },
  );
  const project = await readProject(await writeProject(work(files)));
  expect(project.sql).toBe(work(files).sql);
  expect(Object.keys(project.files)).toEqual(Object.keys(files));
  for (const [name, file] of Object.entries(files)) expect(sameContent(project.files[name]!, file), name).toBe(true);
});

it('salva le modifiche a un Parquet', async () => {
  const original = Object.values(EXAMPLES.parquet.files).find((file) => file.kind === 'parquet')!;
  if (original.kind !== 'parquet') throw new Error('manca il Parquet');
  const edited = addRow(original);
  const project = await readProject(await writeProject(work(byName(edited))));
  expect(sameContent(project.files[edited.name]!, edited)).toBe(true);
});

it('apre un progetto ricompresso a mano, con un file in più e uno in meno', async () => {
  const entries = unzipSync(await writeProject(work(EXAMPLES.csv.files)));
  delete entries['sorgenti/clienti.csv'];
  entries['sorgenti/nuovo.csv'] = strToU8('a,b\n1,2\n');
  entries['sorgenti/.DS_Store'] = strToU8('x');
  const inFolder = Object.fromEntries(Object.entries(entries).map(([path, data]) => [`mio/${path}`, data]));
  const project = await readProject(zipSync({ '__MACOSX/progetto.json': strToU8('x'), ...inFolder }));
  expect(Object.keys(project.files)).toEqual(['movimenti.csv', 'nuovo.csv']);
});

it.each([
  ['non è uno ZIP', strToU8('ciao')],
  ['non è un progetto', zipSync({ 'a.txt': strToU8('a') })],
  ['progetto.json non è valido', zipSync({ 'pipeline.sql': strToU8(''), 'progetto.json': strToU8('null') })],
  ['più recente', zipSync({ 'pipeline.sql': strToU8('a'), 'progetto.json': manifest({ format: 2 }) })],
  ['usa Spark 5.0.0', zipSync({ 'pipeline.sql': strToU8('a'), 'progetto.json': manifest({ version: '5.0.0' }) })],
  ['rotto.parquet', zipSync({ 'pipeline.sql': strToU8('a'), 'progetto.json': manifest(), 'sorgenti/rotto.parquet': strToU8('PAR1') })],
])('spiega perché non si apre: %s', async (message, bytes) => {
  await expect(readProject(bytes)).rejects.toThrow(message);
});

it('uno script vuoto va bene', async () => {
  expect((await readProject(await writeProject({ ...work({}), sql: '' }))).sql).toBe('');
});
