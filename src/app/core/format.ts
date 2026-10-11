import { FieldType } from './models';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

export function fmtCompact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${nf1.format(n / 1e9)}B`;
  if (a >= 1e6) return `${nf1.format(n / 1e6)}M`;
  if (a >= 1e4) return `${nf1.format(n / 1e3)}K`;
  return nf0.format(n);
}

export function fmtKpi(n: number, fmt: 'money' | 'number' | 'percent'): string {
  if (fmt === 'money') return `AED ${fmtCompact(n)}`;
  if (fmt === 'percent') return `${nf1.format(n)}%`;
  return n >= 10000 ? fmtCompact(n) : nf0.format(Math.round(n));
}

export function fmtDate(v: unknown): string {
  if (!v) return '';
  const d = new Date(String(v) + 'T00:00:00');
  if (isNaN(d.getTime())) return String(v);
  return `${String(d.getDate()).padStart(2, '0')} ${MON[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtCell(v: unknown, type: FieldType): string {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'money': return nf2.format(Number(v));
    case 'number': return nf0.format(Number(v));
    case 'percent': return `${nf1.format(Number(v))}%`;
    case 'date': return fmtDate(v);
    case 'bool': return v ? 'Yes' : 'No';
    default: return String(v);
  }
}

export const isNumeric = (t: FieldType) => t === 'money' || t === 'number' || t === 'percent';
