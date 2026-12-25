import { useEffect, useState } from 'react';
import { hasSavedWork } from '@/lib/workspace-db';
import { exampleRoute, routes } from '@/routes';
import { useTheme } from '@/theme';
import editorDark from './assets/editor-dark.webp';
import editorLight from './assets/editor-light.webp';
import { ExampleList, type Example } from './components/example-list';
import { Facts, type Fact } from './components/facts';
import { FeatureList, type Feature } from './components/feature-list';
import { Footer } from './components/footer';
import { Header, type NavLink } from './components/header';
import { Hero } from './components/hero';
import { LinkButton } from './components/link-button';
import styles from './HomePage.module.css';

const REPO_URL = 'https://github.com/trash-maker/spark-lab-app';

const NAV_LINKS: NavLink[] = [
  { label: 'Cosa puoi fare', href: '#funzioni' },
  { label: 'Esempi', href: '#esempi' },
  { label: 'Dati e limiti', href: '#limiti' },
];

const FEATURES: Feature[] = [
  {
    title: 'Carica e modifica le sorgenti',
    description: 'CSV, Parquet, testo e file EBCDIC posizionali con il loro copybook COBOL. I valori si correggono direttamente nella tabella.',
  },
  {
    title: 'Scegli la versione di Spark',
    description: 'Spark 3.5.3 o 4.3.0, con o senza modalità ANSI: cambiano la sintassi accettata, i risultati e gli errori.',
  },
  {
    title: 'Trova gli errori mentre scrivi',
    description: 'L’editor controlla la sintassi con la grammatica ufficiale di Spark e segna il punto esatto da correggere.',
  },
  {
    title: 'Guarda ogni step',
    description: 'Lo script diventa un grafo. Lo esegui tutto o uno step alla volta, e di ognuno vedi stato, durata, output e schema.',
  },
  {
    title: 'Lavora con il JSON',
    description: 'from_json, to_json, schema_of_json e get_json_object si comportano come in Spark, anche con dati incompleti o rovinati.',
  },
  {
    title: 'Porta via tutto in un file',
    description: 'Script, sorgenti e impostazioni in uno ZIP, da riaprire su un altro computer o da passare a un collega.',
  },
];

const EXAMPLES: Example[] = [
  {
    to: exampleRoute('csv'),
    kind: 'csv',
    title: 'Movimenti e clienti',
    description: 'Due CSV, una pulizia, un join con gli scarti e un report per provincia.',
  },
  {
    to: exampleRoute('ebcdic'),
    kind: 'ebcdic',
    title: 'Un file dal mainframe',
    description: 'Record EBCDIC di lunghezza variabile, letti con il loro copybook come fa Cobrix.',
  },
  {
    to: exampleRoute('parquet'),
    kind: 'parquet',
    title: 'Parquet e testo',
    description: 'Vendite da un Parquet, con tipi e liste già nel file, insieme alle righe di un file di testo.',
  },
];

const FACTS: Fact[] = [
  {
    title: 'I tuoi dati restano nel browser',
    paragraphs: [
      'File e script non vengono inviati a nessun server: la pipeline gira sul tuo computer.',
      'Il lavoro si salva da solo in questo browser. Se svuoti i dati del sito si perde, quindi scarica il progetto per tenerne una copia.',
    ],
  },
  {
    title: 'È una simulazione, non un cluster',
    paragraphs: [
      'Lo script viene tradotto ed eseguito da DuckDB, un database che gira nel browser. I risultati sono confrontati con quelli di Spark vero su centinaia di casi, ma alcune funzioni mancano ancora.',
      'Serve per scrivere e provare la logica SQL. Non dice nulla sulle prestazioni, e non esegue PySpark o Scala.',
      'Spark Lab è un progetto indipendente, non affiliato ad Apache Spark.',
    ],
  },
];

/** Dimensioni degli screenshot, per riservare lo spazio prima del caricamento. */
const IMAGE_SIZE = { width: 2880, height: 1720 };

export function HomePage() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [hasWork, setHasWork] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    void hasSavedWork().then((found) => isCurrent && setHasWork(found));
    return () => {
      isCurrent = false;
    };
  }, []);

  return (
    <div className={styles.page}>
      <Header links={NAV_LINKS} theme={theme} onThemeChange={setTheme} />
      <main>
        <Hero
          title="Prova le tue pipeline Spark SQL nel browser"
          subtitle="Carichi i file, scrivi lo script e vedi l’output di ogni step. Senza cluster e senza installare nulla."
          actions={
            <>
              <LinkButton to={routes.editor}>{hasWork ? 'Riprendi il tuo lavoro' : 'Apri l’editor'}</LinkButton>
              <LinkButton to="#esempi" variant="secondary">
                Prova un esempio
              </LinkButton>
            </>
          }
          image={{
            src: resolvedTheme === 'dark' ? editorDark : editorLight,
            alt: 'L’editor di Spark Lab: le sorgenti a sinistra, lo script Spark SQL al centro, il grafo degli step eseguiti a destra e sotto l’output del report.',
            ...IMAGE_SIZE,
          }}
        />
        <FeatureList id="funzioni" title="Cosa puoi fare" features={FEATURES} />
        <ExampleList id="esempi" title="Parti da un esempio" subtitle="Si apre nell’editor con dati inventati, pronto da eseguire." examples={EXAMPLES} />
        <Facts id="limiti" facts={FACTS} />
      </main>
      <Footer
        copyright={`© ${new Date().getFullYear()} trash-maker`}
        star={{ text: 'Ti piace Spark Lab? Lascia una stella su GitHub.', label: 'Metti una stella', href: REPO_URL }}
      />
    </div>
  );
}
