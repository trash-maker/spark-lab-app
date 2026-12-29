import type { PipelinePlan } from '@spark-lab/pipeline';
import type { ListAction } from '@spark-lab/sources';
import { addOptions } from '@spark-lab/spark-dialect';
import { useMemo, useState } from 'react';
import { openCobolSource } from '../lib/cobol-source';
import {
  addRecord, chooseVersion, clearVersion, decideOptions, describeRecord, dumpBytes, editField, editRecord, editRecordList, listRecords,
  type RecordSection, type VersionSwitch,
} from '../lib/record-view';
import { readerOf, type EbcdicFile, type SourceFile, type SourceFiles } from '../lib/source-files';

/** Oltre questa soglia l'elenco dei record rallenta il browser. */
const MAX_RECORDS = 300;

/** Vero finché i byte della versione scelta sono ancora quelli di prima. */
const isPending = (sections: RecordSection[], { choice, to, hex }: VersionSwitch) =>
  sections.some((section) => section.kind === 'choice' && section.choice.id === choice && section.choice.active === to && section.choice.hex === hex);

/** Record e campi di un file EBCDIC, letti con le opzioni dell'istruzione che lo usa nello script. */
export function useRecordEditor(file: SourceFile | undefined, plan: PipelinePlan, files: SourceFiles, onChange: (file: EbcdicFile) => void, sql: string, onSqlChange: (sql: string) => void) {
  const [position, setPosition] = useState({ name: '', index: 0 });
  // Vale per i byte per cui è nato: alla prima modifica non è più vero.
  const [refusal, setRefusal] = useState<{ bytes: Uint8Array; reason: string } | null>(null);
  const [switched, setSwitched] = useState<(VersionSwitch & { name: string; index: number }) | null>(null);
  const ebcdic = file?.kind === 'ebcdic' ? file : null;

  const statement = ebcdic && readerOf(plan, ebcdic.name);
  const source = useMemo(() => {
    if (!ebcdic) return null;
    if (!statement) return { ok: false as const, problem: 'Nessuna istruzione dello script legge questo file: aggiungi una vista con USING cobol.' };
    return openCobolSource(statement.options, files);
  }, [ebcdic, files, statement]);
  const list = useMemo(() => (source?.ok ? listRecords(source, MAX_RECORDS) : source), [source]);
  const dump = useMemo(() => (ebcdic && !list?.ok ? dumpBytes(ebcdic.bytes) : []), [ebcdic, list]);

  const wanted = position.name === ebcdic?.name ? position.index : 0;
  const index = list?.ok ? Math.max(0, Math.min(wanted, list.records.length - 1)) : 0;
  const sections = useMemo(() => (source?.ok && list?.ok ? describeRecord(source, index) : []), [index, list, source]);

  if (!ebcdic || !list) return null;
  const save = (bytes: Uint8Array) => onChange({ ...ebcdic, bytes });
  const stale = switched?.name === ebcdic.name && switched.index === index && isPending(sections, switched) ? switched : null;
  /** Salva un record in cui può essere cambiata la versione che vale. */
  const saveVersion = (result: ReturnType<typeof editField>): string | null => {
    if (!result.ok) return result.problem;
    save(result.bytes);
    const next = result.switched;
    // Tornando alla versione di prima i suoi dati sono al loro posto.
    const isBack = next !== null && stale !== null && stale.from === next.to && stale.hex === next.hex;
    if (next) setSwitched(isBack ? null : { ...next, name: ebcdic.name, index });
    return null;
  };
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
      return saveVersion(editField(source, index, field, text));
    },
    /** I dati di un'altra versione rimasti in quella appena scelta. */
    stale,
    onKeepBytes: () => setSwitched(null),
    onChooseVersion: (choice: number, name: string): string | null => (source?.ok ? saveVersion(chooseVersion(source, index, choice, name)) : null),
    onClearVersion: (choice: number, name: string): string | null => {
      if (!source?.ok) return null;
      const result = clearVersion(source, index, choice, name);
      if (!result.ok) return result.problem;
      save(result.bytes);
      setSwitched(null);
      return null;
    },
    /** Aggiunge alla lettura nello script le opzioni per scegliere la versione; restituisce il motivo se non si può. */
    onDecide: (versions: { name: string; values: string }[], field: string): string | null => {
      if (!source?.ok || !statement) return null;
      const result = decideOptions(source, versions, field);
      if (!result.ok) return result.problem;
      const opened = openCobolSource({ ...statement.options, ...result.options }, files);
      if (!opened.ok) return opened.problem;
      onSqlChange(addOptions(sql, statement, result.options));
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
    onRemove: () => {
      if (!source?.ok) return;
      setSwitched(null);
      save(editRecord(source, index, 'remove'));
    },
    onDuplicate: () => {
      if (!source?.ok) return;
      save(editRecord(source, index, 'duplicate'));
      select(index + 1);
    },
  };
}
