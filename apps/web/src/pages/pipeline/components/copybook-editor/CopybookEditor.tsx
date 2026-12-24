import type { LayoutView } from '../../lib/copybook-view';
import styles from './CopybookEditor.module.css';

export interface CopybookEditorProps {
  name: string;
  text: string;
  layout: LayoutView;
  onChange: (text: string) => void;
}

export function CopybookEditor({ name, text, layout, onChange }: CopybookEditorProps) {
  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        {layout.ok && <span>Record di {layout.size} byte al massimo</span>}
      </div>
      <div className={styles.body}>
        <textarea
          className={styles.text}
          aria-label={`Testo di ${name}`}
          value={text}
          wrap="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
        <div className={styles.layout}>
          {layout.ok ? (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Campo</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Dal byte</th>
                  <th scope="col">Lunghezza</th>
                </tr>
              </thead>
              <tbody>
                {layout.rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" style={{ paddingLeft: 12 + row.depth * 16 }}>
                      {row.name}
                    </th>
                    <td>{row.detail}</td>
                    <td className={styles.numeric}>{row.position}</td>
                    <td className={styles.numeric}>{row.size}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={styles.problem} role="alert">
              {layout.problem}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
