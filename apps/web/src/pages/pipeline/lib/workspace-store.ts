import { SPARK_VERSIONS, type SparkVersion } from '@spark-lab/spark-dialect';
import type { SourceFile, SourceFiles } from './source-files';

/** Tutto ciò che si ritrova riaprendo l'app. */
export interface Workspace {
  sql: string;
  version: SparkVersion;
  ansi: boolean;
  files: SourceFiles;
}

export interface WorkspaceStore {
  /** Null se non è mai stato salvato niente, o se il formato non è quello di questa versione. */
  read: () => Promise<Workspace | null>;
  /** Scrive le differenze rispetto all'ultima lettura o scrittura. */
  save: (workspace: Workspace) => Promise<void>;
  clear: () => Promise<void>;
}

interface Settings extends Omit<Workspace, 'files'> {
  format: typeof FORMAT;
  /** La scheda che ha scritto per ultima. */
  owner: string;
  /** I nomi dei file, nell'ordine in cui sono stati aggiunti. */
  fileNames: string[];
}

const FORMAT = 1;
const SETTINGS = 'settings';
const FILES = 'files';
const KEY = 'current';

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const completed = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('scrittura annullata'));
  });

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open('spark-lab', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(SETTINGS);
    request.result.createObjectStore(FILES);
  };
  return result(request);
}

/**
 * Il lavoro salvato in IndexedDB. I file stanno in voci separate, così modificare lo script non li riscrive.
 * Con più schede aperte vale per intero il lavoro dell'ultima che salva: non si mescolano.
 */
export function createWorkspaceStore(): WorkspaceStore {
  const owner = crypto.randomUUID();
  let database: Promise<IDBDatabase> | null = null;
  let saved: SourceFiles = {};
  // Una scrittura alla volta, nell'ordine in cui sono state chieste.
  let last: Promise<unknown> = Promise.resolve();

  const connect = () => {
    database ??= open().catch((error: unknown) => {
      database = null;
      throw error;
    });
    return database;
  };
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = last.then(task);
    last = next.catch(() => undefined);
    return next;
  };

  return {
    read: () =>
      enqueue(async () => {
        const transaction = (await connect()).transaction([SETTINGS, FILES]);
        const store = transaction.objectStore(FILES);
        const [settings, names, contents] = await Promise.all([
          result<Settings | undefined>(transaction.objectStore(SETTINGS).get(KEY)),
          result(store.getAllKeys()),
          result<SourceFile[]>(store.getAll()),
        ]);
        if (settings?.format !== FORMAT || !SPARK_VERSIONS.includes(settings.version)) return null;
        const byName = new Map(names.map((name, i) => [name, contents[i]!]));
        const files = Object.fromEntries(settings.fileNames.flatMap((name) => (byName.has(name) ? [[name, byName.get(name)!]] : [])));
        return { sql: settings.sql, version: settings.version, ansi: settings.ansi, files };
      }),

    save: ({ files, ...settings }) =>
      enqueue(async () => {
        const transaction = (await connect()).transaction([SETTINGS, FILES], 'readwrite');
        const done = completed(transaction);
        const settingsStore = transaction.objectStore(SETTINGS);
        const fileStore = transaction.objectStore(FILES);
        const previous = await result<Settings | undefined>(settingsStore.get(KEY));
        const isMine = previous?.owner === owner;
        if (!isMine) fileStore.clear();
        else for (const name of Object.keys(saved)) if (!files[name]) fileStore.delete(name);
        for (const [name, file] of Object.entries(files)) if (!isMine || saved[name] !== file) fileStore.put(file, name);
        settingsStore.put({ ...settings, format: FORMAT, owner, fileNames: Object.keys(files) } satisfies Settings, KEY);
        await done;
        saved = files;
      }),

    clear: () =>
      enqueue(async () => {
        const transaction = (await connect()).transaction([SETTINGS, FILES], 'readwrite');
        const done = completed(transaction);
        transaction.objectStore(SETTINGS).clear();
        transaction.objectStore(FILES).clear();
        await done;
        saved = {};
      }),
  };
}
