import type { PipelinePlan } from '@spark-lab/pipeline';
import { useMemo, useState } from 'react';
import { columnActions, type ColumnRow } from '../lib/column-rows';
import { readerOf, type SourceFile } from '../lib/source-files';
import { changeStructure, structureRows, type TableFile } from '../lib/structure';

/** La struttura del CSV o del Parquet aperto; null per gli altri file. Le modifiche valgono solo quando si applicano. */
export function useStructureEditor(file: SourceFile | undefined, plan: PipelinePlan, script: string, onApply: (file: TableFile) => void) {
  // Legata al file da cui è partita: se cambia, le colonne potrebbero non essere più quelle.
  const [draft, setDraft] = useState<{ file: TableFile; hasHeader: boolean; rows: ColumnRow[] } | null>(null);
  const table = file?.kind === 'csv' || file?.kind === 'parquet' ? file : null;
  const current = draft && draft.file === table ? draft : null;
  const change = useMemo(() => current && changeStructure(current.file, current.rows, current.hasHeader, script), [current, script]);

  if (!table) return null;
  return {
    open: () => {
      const options = readerOf(plan, table.name)?.options;
      const hasHeader = options === undefined || options.header?.toLowerCase() === 'true';
      setDraft({ file: table, hasHeader, rows: structureRows(table, hasHeader) });
    },
    close: () => setDraft(null),
    editor: current &&
      change && {
        name: table.name,
        typed: table.kind === 'parquet',
        hasHeader: table.kind === 'parquet' || current.hasHeader,
        rowCount: table.kind === 'csv' && current.hasHeader ? Math.max(0, table.rows.length - 1) : table.rows.length,
        rows: current.rows,
        change,
        columnActions: columnActions(current.rows, (rows) => setDraft({ ...current, rows })),
        onApply: () => {
          if (!change.file) return;
          onApply(change.file);
          setDraft(null);
        },
        onCancel: () => setDraft(null),
      },
  };
}
