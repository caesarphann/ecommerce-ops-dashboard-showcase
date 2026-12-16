// Number formatting. Values are labelled USD but are the source's INR amounts, unconverted (DECISIONS #5).
const MINUS = '−';

export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** $25.8M, $412K, $670. `digits` applies to millions. */
export function money(v: number, digits = 1): string {
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(digits)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}K` : a.toFixed(0);
  return `${v < 0 ? MINUS : ''}$${s}`;
}

export const int = (v: number): string => Math.round(v).toLocaleString('en-US');
export const pct = (v: number, digits = 1): string => `${(v * 100).toFixed(digits)}%`;
export const pts = (d: number): string => `${(Math.abs(d) * 100).toFixed(1)} pts`;
export const signed = (v: number, f: (n: number) => string): string => `${v >= 0 ? '+' : MINUS}${f(Math.abs(v))}`;
