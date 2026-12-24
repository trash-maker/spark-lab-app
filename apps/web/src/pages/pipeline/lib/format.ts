export const formatRows = (count: number): string => `${count.toLocaleString('it-IT')} ${count === 1 ? 'riga' : 'righe'}`;

export const formatDuration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} s`;

export function formatBytes(count: number): string {
  if (count < 1024) return `${count} byte`;
  const [size, unit] = count < 1024 ** 2 ? [count / 1024, 'KB'] : [count / 1024 ** 2, 'MB'];
  return `${size.toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${unit}`;
}
