import type { ReactNode } from 'react';
import styles from './Hero.module.css';

export interface HeroProps {
  title: string;
  subtitle: string;
  actions: ReactNode;
  /** Anteprima dell'app. */
  image: { src: string; alt: string; width: number; height: number };
}

export function Hero({ title, subtitle, actions, image }: HeroProps) {
  return (
    <section className={styles.hero}>
      <div className={styles.inner}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.subtitle}>{subtitle}</p>
        <div className={styles.actions}>{actions}</div>
      </div>
      <img className={styles.image} {...image} />
    </section>
  );
}
