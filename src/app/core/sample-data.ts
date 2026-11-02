import { ColumnDef, PageDef, Row } from './models';
import { POOLS } from './pools';
import { TODAY } from './registry';
import { sampleProducts } from './product-samples';
import { listRow } from './product-rules';

/**
 * Sample data, shared by the app's demo mode and the API's database seed so both hold the same records.
 * Plain TypeScript: no Angular imports.
 */

/** Deterministic PRNG so every session sees the same sample company. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Rows for a page, generated deterministically from its column definitions. */
export function generateRows(moduleId: string, def: PageDef): Row[] {
  // Released products come from the product model (one row per product and company).
  if (moduleId === 'product-management' && def.id === 'released-products') return sampleProducts(TODAY).map((d) => listRow(d) as unknown as Row);
  const rng = mulberry32(hash(`${moduleId}/${def.id}`));
  const rows: Row[] = [];
  for (let i = 0; i < def.count; i++) {
    const row = { _id: '' } as Row;
    for (const c of def.columns) row[c.key] = value(c, rng, i);
    def.derive?.(row, rng, i);
    row._id = String(row[def.columns[0].key]);
    rows.push(row);
  }
  // Ensure unique ids for pattern-generated keys.
  const seen = new Set<string>();
  for (const r of rows) { let id = r._id; let n = 1; while (seen.has(id)) id = `${r._id}-${n++}`; seen.add(id); r._id = id; r[def.columns[0].key] = id; }
  // Newest first for transactional lists with a date.
  const d = def.columns.find((c) => c.type === 'date' && c.gen.k === 'date');
  if (d && (def.newestFirst ?? def.group === 'Transactions')) rows.sort((a, b) => String(b[d.key]).localeCompare(String(a[d.key])));
  return rows;
}

/** The next number in a page's sequence, e.g. P-010028, given its existing rows. */
export function nextId(def: PageDef, rows: readonly Row[]): string {
  const c = def.columns[0];
  if (c.type !== 'id' || c.gen.k !== 'seq') return '';
  const max = rows.reduce((a, r) => Math.max(a, Number(String(r[c.key]).replace(/\D/g, '')) || 0), 0);
  return `${c.gen.prefix}${String(max + 1).padStart(c.gen.pad ?? 6, '0')}`;
}

/** Blank record with the next number in sequence and sensible defaults. */
export function blankRow(def: PageDef, rows: readonly Row[]): Row {
  const row: Row = { _id: `new-${Date.now()}` };
  for (const c of def.columns) {
    if (c.type === 'id') row[c.key] = c === def.columns[0] ? nextId(def, rows) : '';
    else if (c.type === 'date') row[c.key] = iso(TODAY);
    else if (c.type === 'status') row[c.key] = (c.options ?? [])[0] ?? '';
    else if (c.type === 'money' || c.type === 'number' || c.type === 'percent') row[c.key] = 0;
    else if (c.type === 'bool') row[c.key] = false;
    else if (c.key === 'currency') row[c.key] = 'AED';
    else row[c.key] = '';
  }
  row._id = String(row[def.columns[0].key] || row._id);
  return row;
}

function value(c: ColumnDef, rng: () => number, i: number): string | number | boolean {
  const g = c.gen;
  const pick = <T>(a: readonly T[]) => a[Math.floor(rng() * a.length)];
  switch (g.k) {
    case 'seq': return `${g.prefix}${String((g.start ?? 1000) + i).padStart(g.pad ?? 6, '0')}`;
    case 'pool': { const pool = typeof g.pool === 'string' ? POOLS[g.pool] : g.pool; return pool?.length ? pick(pool) : ''; }
    case 'cycle': return g.pool.length ? g.pool[i % g.pool.length] : '';
    case 'date': { const d = new Date(TODAY); d.setDate(d.getDate() + Math.round(g.from + rng() * (g.to - g.from))); return iso(d); }
    case 'range': {
      // Skew toward smaller values, like real transaction amounts.
      const v = g.min + Math.pow(rng(), 1.8) * (g.max - g.min);
      const f = Math.pow(10, g.dp ?? 0); return Math.round(v * f) / f;
    }
    case 'status': {
      const w = g.weights ?? g.options.map(() => 1);
      const total = w.reduce((a, b) => a + b, 0); let x = rng() * total;
      for (let j = 0; j < g.options.length; j++) { x -= w[j]; if (x <= 0) return g.options[j]; }
      return g.options[g.options.length - 1];
    }
    case 'pattern': return g.fmt.replace(/#/g, () => String(Math.floor(rng() * 10)));
    case 'bool': return rng() < (g.p ?? 0.5);
    case 'derived': return '';
  }
}
