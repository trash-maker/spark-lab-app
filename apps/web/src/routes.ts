export const routes = {
  home: '/',
  editor: '/editor',
} as const;

/** Parametro dell'editor che apre un esempio: /editor?esempio=ebcdic. */
export const EXAMPLE_PARAM = 'esempio';

export const exampleRoute = (id: string) => `${routes.editor}?${EXAMPLE_PARAM}=${id}`;
