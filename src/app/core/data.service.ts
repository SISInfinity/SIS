import { Injectable, signal } from '@angular/core';
import { ColumnDef, KpiDef, PageDef, Row } from './models';
import { MODULES, MODULE_MAP, TODAY } from './registry';
import { POOLS } from './pools';

/** Deterministic PRNG so every session sees the same sample company. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface SearchHit { moduleId: string; pageId: string; id: string; code: string; title: string; pageName: string; moduleName: string; }

/**
 * In-memory data layer standing in for the ERP service tier.
 * All reads that a real backend would serve go through `load*` methods that
 * resolve asynchronously, so loading states are exercised exactly as they
 * would be against a network API.
 */
@Injectable({ providedIn: 'root' })
export class DataService {
  private store = new Map<string, Row[]>();
  /** Bumped on every write so computed views re-evaluate. */
  readonly version = signal(0);
  latency = { min: 260, max: 620 };

  private key(m: string, p: string) { return `${m}/${p}`; }

  page(m: string, p: string): PageDef | undefined { return MODULE_MAP.get(m)?.pages.find((x) => x.id === p); }

  /** Synchronous access — for aggregates already known to be in memory. */
  rows(m: string, p: string): Row[] {
    const k = this.key(m, p);
    let rows = this.store.get(k);
    if (!rows) {
      const def = this.page(m, p);
      rows = def ? this.generate(k, def) : [];
      this.store.set(k, rows);
    }
    return rows;
  }

  /** Asynchronous read with realistic latency. */
  load(m: string, p: string): Promise<Row[]> {
    return this.delay().then(() => this.rows(m, p).slice());
  }

  loadRecord(m: string, p: string, id: string): Promise<Row | undefined> {
    return this.delay(0.6).then(() => { const r = this.rows(m, p).find((x) => x._id === id); return r ? { ...r } : undefined; });
  }

  save(m: string, p: string, row: Row): Promise<Row> {
    return this.delay(0.5).then(() => {
      const rows = this.rows(m, p);
      const i = rows.findIndex((x) => x._id === row._id);
      const copy = { ...row };
      if (i >= 0) rows[i] = copy; else rows.unshift(copy);
      this.version.update((v) => v + 1);
      return copy;
    });
  }

  remove(m: string, p: string, ids: string[]): Promise<number> {
    return this.delay(0.5).then(() => {
      const set = new Set(ids);
      const rows = this.rows(m, p);
      const before = rows.length;
      this.store.set(this.key(m, p), rows.filter((r) => !set.has(r._id)));
      this.version.update((v) => v + 1);
      return before - this.store.get(this.key(m, p))!.length;
    });
  }

  /** Blank record with the next number in sequence and sensible defaults. */
  blank(m: string, p: string): Row {
    const def = this.page(m, p)!;
    const rows = this.rows(m, p);
    const row: Row = { _id: `new-${Date.now()}` };
    for (const c of def.columns) {
      if (c.type === 'id') {
        const g = c.gen;
        if (g.k === 'seq') {
          const max = rows.reduce((a, r) => Math.max(a, Number(String(r[c.key]).replace(/\D/g, '')) || 0), 0);
          row[c.key] = `${g.prefix}${String(max + 1).padStart(g.pad ?? 6, '0')}`;
        } else row[c.key] = '';
      } else if (c.type === 'date') row[c.key] = iso(TODAY);
      else if (c.type === 'status') row[c.key] = (c.options ?? [])[0] ?? '';
      else if (c.type === 'money' || c.type === 'number' || c.type === 'percent') row[c.key] = 0;
      else if (c.type === 'bool') row[c.key] = false;
      else if (c.key === 'currency') row[c.key] = 'AED';
      else row[c.key] = '';
    }
    row._id = String(row[def.columns[0].key] || row._id);
    return row;
  }

  /* --------------------------- aggregates --------------------------- */

  kpi(m: string, k: KpiDef): number {
    let rows = this.rows(m, k.page);
    if (k.where) { const set = new Set(k.where.in); rows = rows.filter((r) => set.has(String(r[k.where!.field]))); }
    if (k.agg === 'count') return rows.length;
    const vals = rows.map((r) => Number(r[k.field!]) || 0);
    const sum = vals.reduce((a, b) => a + b, 0);
    return k.agg === 'sum' ? sum : vals.length ? sum / vals.length : 0;
  }

  /** Same KPI evaluated over the preceding 30-day window, used for the delta badge. */
  kpiTrend(m: string, k: KpiDef): number[] {
    const def = this.page(m, k.page);
    const dateCol = def?.columns.find((c) => c.type === 'date');
    if (!dateCol) return [];
    const rows = this.rows(m, k.page).filter((r) => !k.where || k.where.in.includes(String(r[k.where.field])));
    const buckets = new Array(8).fill(0);
    for (const r of rows) {
      const age = Math.floor((TODAY.getTime() - new Date(String(r[dateCol.key]) + 'T00:00:00').getTime()) / (86400000 * 14));
      const b = 7 - age;
      if (b >= 0 && b < 8) buckets[b] += k.agg === 'count' || !k.field ? 1 : Number(r[k.field]) || 0;
    }
    return buckets;
  }

  /** Monthly series for the last `months` months (value 'id' means count of records). */
  monthly(m: string, page: string, dateKey: string, valueKey: string, months = 6, filter?: (r: Row) => boolean) {
    // Never chart months before the first record: start at the earliest month with data (minimum three months).
    const first = this.rows(m, page).reduce((a, r) => { const d = String(r[dateKey]); return d && d < a ? d : a; }, '9999');
    if (first !== '9999') {
      const fd = new Date(first + 'T00:00:00');
      const span = (TODAY.getFullYear() - fd.getFullYear()) * 12 + TODAY.getMonth() - fd.getMonth() + 1;
      months = Math.max(3, Math.min(months, span));
    }
    const labels: string[] = []; const keys: string[] = [];
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(TODAY.getFullYear(), TODAY.getMonth() - i, 1);
      labels.push(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + (i === 0 ? ' (to date)' : ''));
      keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    const vals = new Array(months).fill(0);
    for (const r of this.rows(m, page)) {
      if (filter && !filter(r)) continue;
      const i = keys.indexOf(String(r[dateKey]).slice(0, 7));
      if (i >= 0) vals[i] += valueKey === 'id' ? 1 : Number(r[valueKey]) || 0;
    }
    return { labels, values: vals };
  }

  breakdown(m: string, page: string, field: string): { label: string; value: number }[] {
    const counts = new Map<string, number>();
    for (const r of this.rows(m, page)) counts.set(String(r[field]), (counts.get(String(r[field])) ?? 0) + 1);
    const def = this.page(m, page)?.columns.find((c) => c.key === field);
    const order = def?.options ?? [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
    return order.filter((o) => counts.has(o)).map((o) => ({ label: o, value: counts.get(o)! }));
  }

  /* ----------------------------- search ----------------------------- */

  search(q: string, limit = 8): SearchHit[] {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const hits: SearchHit[] = [];
    for (const mod of MODULES) {
      for (const p of mod.pages) {
        const idKey = p.columns[0].key;
        let perPage = 0;
        for (const r of this.rows(mod.id, p.id)) {
          if (perPage >= 3) break; // keep results varied across lists
          const id = String(r[idKey]); const title = String(r[p.titleKey] ?? '');
          if (id.toLowerCase().includes(s) || title.toLowerCase().includes(s)) {
            hits.push({ moduleId: mod.id, pageId: p.id, id: r._id, code: id, title, pageName: p.name, moduleName: mod.name });
            perPage++;
            if (hits.length >= limit) return hits;
          }
        }
      }
    }
    return hits;
  }

  /* --------------------------- generation --------------------------- */

  private delay(scale = 1) {
    const ms = (this.latency.min + Math.random() * (this.latency.max - this.latency.min)) * scale;
    return new Promise<void>((res) => setTimeout(res, ms));
  }

  private generate(k: string, def: PageDef): Row[] {
    const rng = mulberry32(hash(k));
    const rows: Row[] = [];
    for (let i = 0; i < def.count; i++) {
      const row = { _id: '' } as Row;
      for (const c of def.columns) row[c.key] = this.value(c, rng, i);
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

  private value(c: ColumnDef, rng: () => number, i: number): string | number | boolean {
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
}
