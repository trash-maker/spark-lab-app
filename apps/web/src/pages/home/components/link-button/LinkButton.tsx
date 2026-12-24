import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import styles from './LinkButton.module.css';

export interface LinkButtonProps {
  /** Una pagina dell'app, oppure una sezione di questa (#esempi). */
  to: string;
  variant?: 'primary' | 'secondary';
  children: ReactNode;
}

/** Un link con l'aspetto di un pulsante. */
export function LinkButton({ to, variant = 'primary', children }: LinkButtonProps) {
  const className = `${styles.button} ${styles[variant]}`;
  // Il router non scorre fino alle sezioni: ci pensa il browser.
  if (to.startsWith('#'))
    return (
      <a href={to} className={className}>
        {children}
      </a>
    );
  return (
    <Link to={to} className={className}>
      {children}
    </Link>
  );
}
