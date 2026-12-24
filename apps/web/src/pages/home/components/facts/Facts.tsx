import styles from './Facts.module.css';

export interface Fact {
  title: string;
  paragraphs: string[];
}

export interface FactsProps {
  id: string;
  facts: Fact[];
}

/** Note da leggere con calma, una accanto all'altra. */
export function Facts({ id, facts }: FactsProps) {
  return (
    <div id={id} className={styles.band}>
      <div className={styles.inner}>
        {facts.map((fact) => (
          <section key={fact.title}>
            <h2 className={styles.title}>{fact.title}</h2>
            {fact.paragraphs.map((text) => (
              <p key={text} className={styles.text}>
                {text}
              </p>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
