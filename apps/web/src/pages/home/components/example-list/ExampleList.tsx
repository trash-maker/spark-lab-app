import { Link } from 'react-router-dom';
import styles from './ExampleList.module.css';

export interface Example {
  to: string;
  kind: 'csv' | 'ebcdic' | 'parquet';
  title: string;
  description: string;
}

export interface ExampleListProps {
  id: string;
  title: string;
  subtitle: string;
  examples: Example[];
}

const GLYPHS: Record<Example['kind'], string> = { csv: 'CSV', ebcdic: 'EBC', parquet: 'PQT' };

export function ExampleList({ id, title, subtitle, examples }: ExampleListProps) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.title}>
        {title}
      </h2>
      <p className={styles.subtitle}>{subtitle}</p>
      <ul className={styles.list}>
        {examples.map((example) => (
          <li key={example.to}>
            <Link to={example.to} className={styles.card}>
              <span className={`${styles.glyph} ${styles[example.kind]}`} aria-hidden="true">
                {GLYPHS[example.kind]}
              </span>
              <span className={styles.name}>{example.title}</span>
              <span className={styles.description}>{example.description}</span>
              <span className={styles.action} aria-hidden="true">
                Apri nell’editor
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
