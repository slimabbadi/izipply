/** A share as a whole percentage, never rounding a real count down to nothing. */
export function percent(count: number, total: number): string {
  if (!total) return '0%';
  const value = Math.round((count / total) * 100);
  return count > 0 && value === 0 ? '<1%' : `${value}%`;
}

/** A bar's width; a real count always keeps a visible sliver. */
export function width(count: number, total: number): string {
  return count && total ? `${Math.max((count / total) * 100, 1.5)}%` : '0%';
}

export function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}
