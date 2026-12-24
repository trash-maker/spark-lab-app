import { Link } from 'react-router-dom';
import { routes } from '@/routes';
import styles from './NotFoundPage.module.css';

export function NotFoundPage() {
  return (
    <main className={styles.page}>
      <h1>Pagina non trovata</h1>
      <Link to={routes.home}>Torna alla pagina iniziale</Link>
    </main>
  );
}
