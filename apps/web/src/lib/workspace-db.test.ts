import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { createWorkspaceStore } from '@/pages/pipeline/lib/workspace-store';
import { hasSavedWork } from './workspace-db';

it('sa se c’è del lavoro salvato', async () => {
  expect(await hasSavedWork()).toBe(false);
  const store = createWorkspaceStore();
  await store.save({ sql: '', version: '4.3.0', ansi: true, files: {} });
  expect(await hasSavedWork()).toBe(true);
  await store.clear();
  expect(await hasSavedWork()).toBe(false);
});

it('se il browser non lascia leggere vale come niente', async () => {
  vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error('negato');
  });
  expect(await hasSavedWork()).toBe(false);
});
