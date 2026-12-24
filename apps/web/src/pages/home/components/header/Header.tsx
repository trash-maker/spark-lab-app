import { Brand } from '@/components/brand';
import { ThemeToggle, type ThemeOption } from '@/components/theme-toggle';
import styles from './Header.module.css';

/** Link a una sezione della pagina. */
export interface NavLink {
  label: string;
  href: string;
}

export interface HeaderProps {
  links: NavLink[];
  theme: ThemeOption;
  onThemeChange: (theme: ThemeOption) => void;
}

export function Header({ links, theme, onThemeChange }: HeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Brand />
        <nav className={styles.nav} aria-label="Sezioni della pagina">
          {links.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <ThemeToggle value={theme} onChange={onThemeChange} />
      </div>
    </header>
  );
}
