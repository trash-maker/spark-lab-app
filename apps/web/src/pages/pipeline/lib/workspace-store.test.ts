import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import type { SourceFile } from './source-files';
import { createWorkspaceStore, type Workspace } from './workspace-store';

const ebcdic: SourceFile = { kind: 'ebcdic', name: 'z.ebc', bytes: Uint8Array.of(0, 0xc1, 0xff) };
const csv: SourceFile = { kind: 'csv', name: 'a.csv', delimiter: ';', rows: [['id'], ['1']] };
const work: Workspace = { sql: 'SELECT 1', version: '4.3.0', ansi: false, files: { 'z.ebc': ebcdic, 'a.csv': csv } };
const reopen = () => createWorkspaceStore().read();

beforeEach(() => createWorkspaceStore().clear());

it('si ritrova tutto, con i file nello stesso ordine', async () => {
  expect(await reopen()).toBeNull();
  await createWorkspaceStore().save(work);
  const read = await reopen();
  expect(read).toEqual(work);
  expect(Object.keys(read!.files)).toEqual(['z.ebc', 'a.csv']);
});

it('le modifiche successive aggiornano, aggiungono e tolgono file', async () => {
  const store = createWorkspaceStore();
  await store.save(work);
  const changed = { ...work, sql: 'SELECT 2', files: { 'a.csv': { ...csv, rows: [['id']] }, 'b.csv': { ...csv, name: 'b.csv' } } };
  await store.save(changed);
  expect(await reopen()).toEqual(changed);
});

it('con due schede vale per intero il lavoro dell’ultima', async () => {
  const [first, second] = [createWorkspaceStore(), createWorkspaceStore()];
  await first.save(work);
  await second.save({ ...work, files: { 'a.csv': { ...csv, rows: [] } } });
  await first.save({ ...work, sql: 'SELECT 3' });
  expect(await reopen()).toEqual({ ...work, sql: 'SELECT 3' });
});

it('dopo la cancellazione non resta niente', async () => {
  const store = createWorkspaceStore();
  const saving = store.save(work);
  await store.clear();
  await saving;
  expect(await reopen()).toBeNull();
});
