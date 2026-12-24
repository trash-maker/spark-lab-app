import { SPARK_VERSIONS } from '@spark-lab/spark-dialect';
import { parseCsv } from '@spark-lab/sources';
import { strFromU8, strToU8, unzip, zip, type Unzipped } from 'fflate';
import { sourceContent } from './download';
import { readSourceFile, type SourceFile } from './source-files';
import type { Workspace } from './workspace-store';

/** Quello che i file da soli non dicono: impostazioni, e come è stata letta ogni sorgente. */
interface Manifest extends Pick<Workspace, 'version' | 'ansi'> {
  format: number;
  /** Nell'ordine in cui si vedono nell'app. */
  files: ManifestFile[];
}

interface ManifestFile {
  name: string;
  kind: SourceFile['kind'];
  delimiter?: string;
}

const FORMAT = 1;
const MANIFEST = 'progetto.json';
const SCRIPT = 'pipeline.sql';
const SOURCES = 'sorgenti/';

/** Tutto il lavoro in uno ZIP: lo script e le sorgenti si possono usare anche senza Spark Lab. */
export async function writeProject({ sql, version, ansi, files }: Workspace): Promise<Uint8Array> {
  const sources = Object.values(files);
  const contents = await Promise.all(sources.map(sourceContent));
  const manifest: Manifest = {
    format: FORMAT,
    version,
    ansi,
    files: sources.map((file) => ({ name: file.name, kind: file.kind, ...(file.kind === 'csv' && { delimiter: file.delimiter }) })),
  };
  const entries = Object.fromEntries(contents.map((content, i) => [SOURCES + sources[i]!.name, typeof content === 'string' ? strToU8(content) : content]));
  return new Promise((resolve, reject) => {
    zip({ [MANIFEST]: strToU8(`${JSON.stringify(manifest, null, 2)}\n`), [SCRIPT]: strToU8(sql), ...entries }, (error, data) => (error ? reject(error) : resolve(data)));
  });
}

/** Rilegge un progetto, anche se è stato modificato e compresso di nuovo a mano. */
export async function readProject(bytes: Uint8Array): Promise<Workspace> {
  const entries = await new Promise<Unzipped>((resolve, reject) => {
    unzip(bytes, (error, data) => (error ? reject(new Error('non è uno ZIP, o è rovinato')) : resolve(data)));
  });
  // Comprimendo a mano una cartella, i file finiscono un livello più in basso.
  const manifestPath = Object.keys(entries).find((path) => /^(?:[^/]+\/)?progetto\.json$/.test(path) && !path.startsWith('__MACOSX/'));
  const root = manifestPath?.slice(0, -MANIFEST.length) ?? '';
  const script = entries[root + SCRIPT];
  if (manifestPath === undefined || !script) throw new Error(`non è un progetto di Spark Lab: mancano ${MANIFEST} o ${SCRIPT}`);
  const { version, ansi, files } = parseManifest(strFromU8(entries[manifestPath]!));

  const folder = root + SOURCES;
  const listed = files.flatMap((file) => (entries[folder + file.name] ? [file] : []));
  const names = new Set(listed.map(({ name }) => name));
  const added = Object.keys(entries).flatMap((path) => {
    const name = path.startsWith(folder) ? path.slice(folder.length) : '';
    return name === '' || name.startsWith('.') || name.includes('/') || names.has(name) ? [] : [{ name }];
  });
  const sources = await Promise.all(
    [...listed, ...added].map((file) =>
      readAs(file, entries[folder + file.name]!).catch((error: unknown) => {
        throw new Error(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      }),
    ),
  );
  return { sql: new TextDecoder().decode(script), version, ansi, files: Object.fromEntries(sources.map((file) => [file.name, file])) };
}

function parseManifest(text: string): Manifest {
  let manifest: Partial<Manifest> | null;
  try {
    manifest = JSON.parse(text) as Partial<Manifest> | null;
  } catch {
    manifest = null;
  }
  const { format, version, ansi, files } = manifest ?? {};
  if (typeof format === 'number' && format > FORMAT) throw new Error('il progetto viene da una versione più recente di Spark Lab');
  if (format !== FORMAT || typeof ansi !== 'boolean' || !Array.isArray(files) || !files.every((file) => typeof file?.name === 'string')) throw new Error(`${MANIFEST} non è valido`);
  if (!version || !SPARK_VERSIONS.includes(version)) throw new Error(`il progetto usa Spark ${String(version)}, qui ci sono ${SPARK_VERSIONS.join(' e ')}`);
  return { format, version, ansi, files };
}

/** Riapre una sorgente com'era: dal contenuto si potrebbe riconoscere un tipo o un separatore diverso. */
async function readAs({ name, kind, delimiter }: Partial<ManifestFile> & { name: string }, bytes: Uint8Array): Promise<SourceFile> {
  const text = () => new TextDecoder().decode(bytes);
  if (kind === 'csv' && typeof delimiter === 'string' && delimiter !== '') {
    const content = text();
    return { kind, name, delimiter, rows: parseCsv(content, { delimiter }), text: content };
  }
  if (kind === 'copybook' || kind === 'text') return { kind, name, text: text() };
  if (kind === 'ebcdic') return { kind, name, bytes };
  return readSourceFile(name, bytes);
}
