import type { PipelinePlan } from '@spark-lab/pipeline';
import type { ListAction } from '@spark-lab/sources';
import { useMemo, useState } from 'react';
import { openCobolSource } from '../lib/cobol-source';
import { addRecord, describeRecord, dumpBytes, editField, editRecord, editRecordList, listRecords } from '../lib/record-view';
import { readerOf, type EbcdicFile, type SourceFile, type SourceFiles } from '../lib/source-files';

/** Oltre questa soglia l'elenco dei record rallenta il browser. */
const MAX_RECORDS = 300;

/** Record e campi di un file EBCDIC, letti con le opzioni dell'istruzione che lo usa nello script. */
export function useRecordEditor(file: SourceFile | undefined, plan: PipelinePlan, files: SourceFiles, onChange: (file: EbcdicFile) => void) {
  const [position, setPosition] = useState({ name: '', index: 0 });
  // Vale per i byte per cui è nato: alla prima modifica non è più vero.
  const [refusal, setRefusal] = useState<{ bytes: Uint8Array; reason: string } | null>(null);
  const ebcdic = file?.kind === 'ebcdic' ? file : null;

  const source = useMemo(() => {
    if (!ebcdic) return null;
    const statement = readerOf(plan, ebcdic.name);
    if (!statement) return { ok: false as const, problem: 'Nessuna istruzione dello script legge questo file: aggiungi una vista con USING cobol.' };
    return openCobolSource(statement.options, files);
  }, [ebcdic, files, plan]);
  const list = useMemo(() => (source?.ok ? listRecords(source, MAX_RECORDS) : source), [source]);
  const dump = useMemo(() => (ebcdic && !list?.ok ? dumpBytes(ebcdic.bytes) : []), [ebcdic, list]);

  const wanted = position.name === ebcdic?.name ? position.index : 0;
  const index = list?.ok ? Math.max(0, Math.min(wanted, list.records.length - 1)) : 0;
  const sections = useMemo(() => (source?.ok && list?.ok ? describeRecord(source, index) : []), [index, list, source]);

  if (!ebcdic || !list) return null;
  const save = (bytes: Uint8Array) => onChange({ ...ebcdic, bytes });
  const select = (next: number) => setPosition({ name: ebcdic.name, index: next });
  return {
    name: ebcdic.name,
    problem: list.ok ? null : list.problem,
    dump,
    /** Perché l'ultimo record non si è potuto aggiungere. */
    refusal: refusal?.bytes === ebcdic.bytes ? refusal.reason : null,
    count: list.ok ? list.count : 0,
    records: list.ok ? list.records : [],
    selected: index,
    sections,
    onSelect: select,
    /** Restituisce il motivo se il valore non entra nel campo. */
    onEditField: (field: number, text: string): string | null => {
      if (!source?.ok) return null;
      const result = editField(source, index, field, text);
      if (!result.ok) return result.problem;
      save(result.bytes);
      return null;
    },
    /** Restituisce il motivo se la lista non si può modificare così. */
    onEditList: (listId: number, action: ListAction): string | null => {
      if (!source?.ok) return null;
      const result = editRecordList(source, index, listId, action);
      if (!result.ok) return result.problem;
      save(result.bytes);
      return null;
    },
    onAdd: () => {
      if (!source?.ok || !list.ok) return;
      const result = addRecord(source);
      if (!result.ok) return setRefusal({ bytes: ebcdic.bytes, reason: result.problem });
      save(result.bytes);
      select(list.count);
    },
    onRemove: () => source?.ok && save(editRecord(source, index, 'remove')),
    onDuplicate: () => {
      if (!source?.ok) return;
      save(editRecord(source, index, 'duplicate'));
      select(index + 1);
    },
  };
}
