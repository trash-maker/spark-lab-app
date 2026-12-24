import type { ReactNode } from 'react';
import styles from './TabBar.module.css';

export interface TabBarProps {
  label: string;
  tabs: { id: string; label: string }[];
  active: string;
  onSelect: (id: string) => void;
  /** Contenuto a destra delle schede. */
  children?: ReactNode;
}

export function TabBar({ label, tabs, active, onSelect, children }: TabBarProps) {
  return (
    <nav className={styles.bar} aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={tab.id === active}
          className={`${styles.tab} ${tab.id === active ? styles.active : ''}`}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
      <div className={styles.aside}>{children}</div>
    </nav>
  );
}
