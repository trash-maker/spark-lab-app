import { Link } from 'react-router-dom';
import { routes } from '@/routes';
import styles from './Brand.module.css';

/** Marchio dell'app, che porta alla home. */
export function Brand() {
  return (
    <Link to={routes.home} className={styles.brand}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--color-brand)" />
        <path d="M18 5 8 18h6l-2 9 11-14h-7z" fill="var(--color-on-brand)" />
      </svg>
      Spark Lab
    </Link>
  );
}
