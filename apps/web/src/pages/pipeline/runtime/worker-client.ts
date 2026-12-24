type Response<Result> = { id: number; result: Result } | { id: number; error: string };

/** Chiama un worker che risponde con `serve`, una promessa per ogni richiesta. */
export function connectWorker<Request, Result>(worker: Worker, failure: string) {
  const waiting = new Map<number, { resolve: (result: Result) => void; reject: (error: Error) => void }>();
  let nextId = 0;

  worker.addEventListener('message', ({ data }: MessageEvent<Response<Result>>) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) request?.reject(new Error(data.error));
    else request?.resolve(data.result);
  });
  worker.addEventListener('error', (event) => {
    for (const request of waiting.values()) request.reject(new Error(event.message || failure));
    waiting.clear();
  });

  return (request: Request, transfer: Transferable[] = []) =>
    new Promise<Result>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, request }, transfer);
    });
}

/** Il lato del worker: ogni eccezione torna a chi ha chiamato come messaggio. */
export function serve<Request, Result>(
  handle: (request: Request) => Promise<Result>,
  describe = (error: unknown) => (error instanceof Error ? error.message : String(error)),
): void {
  self.addEventListener('message', async ({ data }: MessageEvent<{ id: number; request: Request }>) => {
    let response: Response<Result>;
    try {
      response = { id: data.id, result: await handle(data.request) };
    } catch (error) {
      response = { id: data.id, error: describe(error) };
    }
    self.postMessage(response);
  });
}
