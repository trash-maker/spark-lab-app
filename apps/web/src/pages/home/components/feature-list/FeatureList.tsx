import styles from './FeatureList.module.css';

export interface Feature {
  title: string;
  description: string;
}

export interface FeatureListProps {
  id: string;
  title: string;
  features: Feature[];
}

export function FeatureList({ id, title, features }: FeatureListProps) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-title`}>
      <div className={styles.inner}>
        <h2 id={`${id}-title`} className={styles.title}>
          {title}
        </h2>
        <dl className={styles.grid}>
          {features.map((feature) => (
            <div key={feature.title}>
              <dt>{feature.title}</dt>
              <dd>{feature.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
