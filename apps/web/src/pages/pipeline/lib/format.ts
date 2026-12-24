export const formatRows = (count: number): string => `${count.toLocaleString('it-IT')} ${count === 1 ? 'riga' : 'righe'}`;

export const formatDuration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} s`;
