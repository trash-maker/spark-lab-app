import styles from './NumberInput.module.css';

export interface NumberInputProps {
  id?: string;
  /** Serve se non c'è già un'etichetta collegata a `id`. */
  label?: string;
  /** NaN quando il campo è vuoto. */
  value: number;
  min?: number;
  onChange: (value: number) => void;
}

export function NumberInput({ id, label, value, min = 0, onChange }: NumberInputProps) {
  return (
    <input
      id={id}
      className={`input ${styles.number}`}
      type="number"
      inputMode="numeric"
      min={min}
      aria-label={label}
      value={Number.isNaN(value) ? '' : value}
      onChange={(event) => onChange(event.target.valueAsNumber)}
    />
  );
}
