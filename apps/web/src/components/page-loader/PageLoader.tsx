import styles from './PageLoader.module.css';

export interface PageLoaderProps {
  text: string;
}

export function PageLoader({ text }: PageLoaderProps) {
  return (
    <p className={styles.loader} role="status">
      {text}
    </p>
  );
}
