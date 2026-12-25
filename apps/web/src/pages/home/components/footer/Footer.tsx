import styles from './Footer.module.css';

export interface FooterStarCta {
  /** Frase di invito, es. "Ti è utile? Lascia una stella". */
  text: string;
  /** Testo del pulsante. */
  label: string;
  /** Indirizzo del repository. */
  href: string;
}

export interface FooterProps {
  copyright: string;
  /** Invito facoltativo a mettere una stella al repository. */
  star?: FooterStarCta;
}

export function Footer({ copyright, star }: FooterProps) {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        {star && (
          <div className={styles.star}>
            <p className={styles.starText}>{star.text}</p>
            <a className={styles.starButton} href={star.href} target="_blank" rel="noopener noreferrer">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M12 2.5l2.9 5.9 6.6 1-4.8 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.5 9.4l6.6-1z"
                  fill="currentColor"
                />
              </svg>
              {star.label}
              <span className="srOnly"> (si apre in una nuova scheda)</span>
            </a>
          </div>
        )}
        <p className={styles.copyright}>{copyright}</p>
      </div>
    </footer>
  );
}
