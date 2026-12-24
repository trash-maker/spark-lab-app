import styles from './Footer.module.css';

export interface FooterProps {
  text: string;
  link: { label: string; href: string };
}

export function Footer({ text, link }: FooterProps) {
  return (
    <footer className={styles.footer}>
      <p>{text}</p>
      <a href={link.href}>{link.label}</a>
    </footer>
  );
}
