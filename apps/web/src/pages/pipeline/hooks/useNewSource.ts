import type { PipelinePlan } from '@spark-lab/pipeline';
import { parseSchema, schemaText } from '@spark-lab/sources';
import { useMemo, useState } from 'react';
import { columnActions, readRows, toRows } from '../lib/column-rows';
import { layoutActions } from '../lib/layout-rows';
import { buildNewSource, changeKind, csvPreview, newDraft, type NewSourceDraft, type NewSourceKind } from '../lib/new-source';
import type { SourceFile, SourceFiles } from '../lib/source-files';

/** Lo stato della scheda «Nuova sorgente»: resta anche passando a un'altra scheda, finché non si crea o si annulla. */
export function useNewSource(files: SourceFiles, plan: PipelinePlan, onCreate: (files: SourceFile[], sql: string | null) => void) {
  const [draft, setDraft] = useState<NewSourceDraft | null>(null);
  // I problemi si mostrano dal primo tentativo in poi: mentre si compila sarebbero sempre lì.
  const [attempted, setAttempted] = useState(false);
  const result = useMemo(() => draft && buildNewSource(draft, files, plan), [draft, files, plan]);

  const change = (patch: Partial<NewSourceDraft>) => setDraft((current) => current && { ...current, ...patch });
  const close = () => {
    setDraft(null);
    setAttempted(false);
  };
  const open = (kind: NewSourceKind) => setDraft((current) => (current ? changeKind(current, kind) : newDraft(kind, files)));

  return {
    open,
    close,
    editor: draft &&
      result && {
        draft,
        result,
        problem: attempted ? result.problem : null,
        preview: csvPreview(result.files[0]),
        schema: schemaText(draft.columns.flatMap((row) => { const read = readRows([row]); return read.ok ? read.columns : []; })),
        onChange: change,
        onKind: open,
        onCancel: close,
        onCreate: () => {
          setAttempted(true);
          if (result.problem !== null) return;
          onCreate(result.files, draft.addRead ? result.sql : null);
          close();
        },
        columnActions: columnActions(draft.columns, (columns) => change({ columns })),
        layoutActions: layoutActions(draft.layout, (layout) => change({ layout })),
        /** Riempie la tabella da uno schema scritto; restituisce il motivo se non si capisce. */
        onSchema: (text: string): string | null => {
          const parsed = parseSchema(text);
          if (!parsed.ok) return parsed.problem;
          change({ columns: toRows(parsed.columns, false) });
          return null;
        },
      },
  };
}
