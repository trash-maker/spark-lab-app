/** Il database del browser con il lavoro salvato. Sta fuori dall'editor perché la home vuole solo sapere se c'è. */
export const SETTINGS = 'settings';
export const FILES = 'files';
export const KEY = 'current';

export const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function openWorkspaceDb(): Promise<IDBDatabase> {
  const request = indexedDB.open('spark-lab', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(SETTINGS);
    request.result.createObjectStore(FILES);
  };
  return result(request);
}

/** Vero se l'editor ha già salvato qualcosa. Falso anche quando il browser non lascia leggere. */
export async function hasSavedWork(): Promise<boolean> {
  try {
    const database = await openWorkspaceDb();
    const saved = await result(database.transaction(SETTINGS).objectStore(SETTINGS).count(KEY));
    database.close();
    return saved > 0;
  } catch {
    return false;
  }
}
