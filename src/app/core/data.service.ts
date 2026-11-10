import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { ColumnDef, KpiDef, PageDef, Row } from './models';
import { MODULES, MODULE_MAP, TODAY } from './registry';
import { blankRow, generateRows } from './sample-data';
import { SessionService } from './session.service';

export interface SearchHit { moduleId: string; pageId: string; id: string; code: string; title: string; pageName: string; moduleName: string; }

/**
 * Data layer for every list page.
 *
 * With the API configured, records come from the server and are cached here per page;
 * synchronous readers (dashboards, related grids, search) see the cache and refresh when it fills.
 * In demo mode, records are generated in the browser and kept in memory.
 */
@Injectable({ providedIn: 'root' })
export class DataService {
  private store = new Map<string, Row[]>();
  /** Bumped on every write so computed views re-evaluate. */
  readonly version = signal(0);
  latency = { min: 260, max: 620 };
  private api = inject(ApiService);
  private session = inject(SessionService);

  /* A view page (e.g. Draft purchase orders) reads, saves and deletes the records of the page it views. */
  private base(m: string, p: string): string { return this.page(m, p)?.view?.page ?? p; }
  private viewFilter(m: string, p: string): ((r: Row) => boolean) | null {
    const v = this.page(m, p)?.view;
    if (!v) return null;
    const statuses = v.status ? new Set(v.status) : null;
    const me = this.session.user().name;
    return (r) => (!statuses || statuses.has(String(r['status']))) && (!v.mine || String(r[v.mine]) === me);
  }
  /** The API client when the app is connected to a server; null in demo mode. */
  get remote(): ApiService | null { return this.api.enabled ? this.api : null; }
  private inflight = new Map<string, Promise<Row[]>>();
  private searches = new Map<string, SearchHit[]>();
  private searchTimer?: ReturnType<typeof setTimeout>;
  private pendingSearch = '';

  /** Forgets cached records, e.g. when someone signs out. */
  clear() { this.store.clear(); this.inflight.clear(); this.searches.clear(); this.version.update((v) => v + 1); }

  private key(m: string, p: string) { return `${m}/${p}`; }

  page(m: string, p: string): PageDef | undefined { return MODULE_MAP.get(m)?.pages.find((x) => x.id === p); }

  /** Synchronous access — for aggregates already known to be in memory. */
  rows(m: string, p: string): Row[] {
    const f = this.viewFilter(m, p);
    if (f) return this.rows(m, this.base(m, p)).filter(f);
    const k = this.key(m, p);
    if (this.api.enabled) {
      this.version(); // re-read when the cache fills
      const cached = this.store.get(k);
      if (!cached && this.page(m, p) && !this.inflight.has(k)) queueMicrotask(() => this.load(m, p).catch(() => undefined));
      return cached ?? [];
    }
    let rows = this.store.get(k);
    if (!rows) {
      const def = this.page(m, p);
      rows = def ? generateRows(m, def) : [];
      this.store.set(k, rows);
    }
    return rows;
  }

  /** Asynchronous read with realistic latency. */
  load(m: string, p: string): Promise<Row[]> {
    const f = this.viewFilter(m, p);
    if (f) return this.load(m, this.base(m, p)).then((rows) => rows.filter(f));
    if (this.api.enabled) {
      const k = this.key(m, p);
      const running = this.inflight.get(k);
      if (running) return running.then((r) => r.slice());
      const req = this.api.get<{ rows: Row[] }>(`${this.path(m, p)}/records`).then((r) => {
        this.store.set(k, r.rows);
        this.version.update((v) => v + 1);
        return r.rows;
      }).finally(() => this.inflight.delete(k));
      this.inflight.set(k, req);
      return req.then((r) => r.slice());
    }
    return this.delay().then(() => this.rows(m, p).slice());
  }

  loadRecord(m: string, p: string, id: string): Promise<Row | undefined> {
    p = this.base(m, p);
    if (this.api.enabled) {
      return this.api.get<Row>(`${this.path(m, p)}/records/${encodeURIComponent(id)}`).catch((e) => { if (e.status === 404) return undefined; throw e; });
    }
    return this.delay(0.6).then(() => { const r = this.rows(m, p).find((x) => x._id === id); return r ? { ...r } : undefined; });
  }

  /** A new record's defaults and the number it is likely to get. */
  loadBlank(m: string, p: string): Promise<Row> {
    p = this.base(m, p);
    if (this.api.enabled) return this.api.get<Row>(`${this.path(m, p)}/blank`);
    return Promise.resolve(this.blank(m, p));
  }

  /** Creates or updates. With the API, a record loaded from the server carries `_version` and is updated; anything else is created. */
  save(m: string, p: string, row: Row): Promise<Row> {
    p = this.base(m, p);
    if (this.api.enabled) {
      const exists = row['_version'] !== undefined;
      const req = exists
        ? this.api.put<Row>(`${this.path(m, p)}/records/${encodeURIComponent(row._id)}`, row)
        : this.api.post<Row>(`${this.path(m, p)}/records`, row);
      return req.then((saved) => { this.upsert(m, p, saved); return saved; });
    }
    return this.delay(0.5).then(() => {
      const rows = this.rows(m, p);
      const i = rows.findIndex((x) => x._id === row._id);
      const copy = { ...row };
      if (i >= 0) rows[i] = copy; else rows.unshift(copy);
      this.version.update((v) => v + 1);
      return copy;
    });
  }

  /** Puts deleted records back under their own numbers (Undo). */
  restore(m: string, p: string, rows: Row[]): Promise<Row[]> {
    p = this.base(m, p);
    if (this.api.enabled) {
      return this.api.post<{ rows: Row[] }>(`${this.path(m, p)}/records/restore`, { rows }).then((r) => { r.rows.forEach((x) => this.upsert(m, p, x)); return r.rows; });
    }
    return Promise.all(rows.map((r) => this.save(m, p, r)));
  }

  remove(m: string, p: string, ids: string[]): Promise<number> {
    p = this.base(m, p);
    if (this.api.enabled) {
      return this.api.post<{ deleted: number; ids: string[] }>(`${this.path(m, p)}/records/delete`, { ids }).then((r) => {
        const k = this.key(m, p); const gone = new Set(r.ids);
        const cur = this.store.get(k);
        if (cur) this.store.set(k, cur.filter((x) => !gone.has(x._id)));
        this.version.update((v) => v + 1);
        return r.deleted;
      });
    }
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
  blank(m: string, p: string): Row { p = this.base(m, p); return blankRow(this.page(m, p)!, this.rows(m, p)); }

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
    if (this.api.enabled) {
      this.version();
      const key = `${s}|${limit}`;
      const hit = this.searches.get(key);
      if (!hit && this.pendingSearch !== key) {
        // Wait for a pause in typing so each keystroke doesn't send a request.
        clearTimeout(this.searchTimer);
        this.pendingSearch = key;
        this.searchTimer = setTimeout(() => this.api.get<{ hits: SearchHit[] }>(`/search?q=${encodeURIComponent(s)}&limit=${limit}`)
          .then((r) => { this.searches.set(key, r.hits); this.version.update((v) => v + 1); })
          .catch(() => undefined)
          .finally(() => { if (this.pendingSearch === key) this.pendingSearch = ''; }), 250);
      }
      return hit ?? [];
    }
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

  private path(m: string, p: string) { return `/modules/${encodeURIComponent(m)}/pages/${encodeURIComponent(p)}`; }

  /** Puts a saved record into the page's cache. */
  upsert(m: string, p: string, row: Row) {
    p = this.base(m, p);
    const cur = this.store.get(this.key(m, p));
    if (cur) {
      const i = cur.findIndex((x) => x._id === row._id);
      if (i >= 0) cur[i] = row; else cur.unshift(row);
    }
    this.version.update((v) => v + 1);
  }

  /** Drops a page's cache so the next read fetches it again. */
  invalidate(m: string, p: string) { p = this.base(m, p); this.store.delete(this.key(m, p)); this.version.update((v) => v + 1); }

  private delay(scale = 1) {
    const ms = (this.latency.min + Math.random() * (this.latency.max - this.latency.min)) * scale;
    return new Promise<void>((res) => setTimeout(res, ms));
  }
}
