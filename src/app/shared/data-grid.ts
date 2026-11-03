import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { ColumnDef, Row } from '../core/models';
import { fmtCell, isNumeric } from '../core/format';
import { readPref, writePref } from '../core/storage';
import { IconComponent } from './icon';
import { StatusPillComponent } from './status-pill';

type Density = 'compact' | 'comfortable';

/** A filter on one column, set from the column header menu. */
export type FilterOp = 'in' | 'contains' | 'eq' | 'begins' | 'notcontains' | 'gt' | 'lt' | 'between' | 'on' | 'after' | 'before';
export interface ColumnFilter { key: string; op: FilterOp; values?: string[]; value?: string; value2?: string; }

/** What the grid draws: a group heading or a data row (ri = row index on this page). */
type GridItem =
  | { kind: 'group'; key: string; label: string; count: number; sums: Record<string, number>; collapsed: boolean }
  | { kind: 'row'; row: Row; ri: number };

interface Layout { w?: Record<string, number>; h?: string[]; o?: string[]; f?: boolean; t?: boolean; g?: string; }

const TEXT_OPS: { op: FilterOp; label: string }[] = [
  { op: 'contains', label: 'contains' }, { op: 'eq', label: 'is exactly' }, { op: 'begins', label: 'begins with' }, { op: 'notcontains', label: 'does not contain' },
];
const NUM_OPS: { op: FilterOp; label: string }[] = [
  { op: 'eq', label: 'is' }, { op: 'gt', label: 'is greater than' }, { op: 'lt', label: 'is less than' }, { op: 'between', label: 'is between' },
];
const DATE_OPS: { op: FilterOp; label: string }[] = [
  { op: 'on', label: 'is on' }, { op: 'after', label: 'is after' }, { op: 'before', label: 'is before' }, { op: 'between', label: 'is between' },
];
/** Columns with at most this many distinct values filter by picking values. */
const MAX_PICK_VALUES = 15;

/**
 * Precision data grid: sort, quick search, status filter, column chooser and
 * resizing, row selection, totals, CSV export and full keyboard operation
 * (arrows / Home / End / PageUp / PageDown move, Space selects, Enter opens).
 *
 * With `advanced` on, each column header opens a menu to sort, filter (by
 * values or a condition), group, move or hide the column; filters show as
 * chips; the quick filter can target one column; and grid options add
 * totals, a frozen first column and grouping. Layout is saved per grid.
 */
@Component({
  selector: 'inf-data-grid',
  imports: [IconComponent, StatusPillComponent],
  templateUrl: './data-grid.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid-host', '[class.grid-advanced]': 'advanced()', '[class.grid-embedded]': 'embedded()',
    '(document:keydown.escape)': 'closeMenus()', '(window:resize)': 'closeHeadMenu()',
  },
})
export class DataGridComponent {
  readonly gridId = input.required<string>();
  readonly columns = input.required<ColumnDef[]>();
  readonly rows = input<Row[]>([]);
  readonly loading = input(false);
  readonly noun = input('record');
  readonly initialStatus = input<string>('');
  /** Starts the grid filtered by this text (e.g. from ?q= in the address). */
  readonly initialQuery = input<string>('');
  /** Column header menus, filter chips, grouping, totals and freezing. */
  readonly advanced = input(false);
  /** Smaller grid inside a record page: no status bar, fewer rows per page. */
  readonly embedded = input(false);
  /** Open a record with a single click on its row (default: double-click, so a click can select). */
  readonly openOnClick = input(false);
  /** Show the row checkboxes for selecting several records. */
  readonly selectable = input(true);
  readonly open = output<Row>();
  readonly selectionChange = output<string[]>();

  private body = viewChild<ElementRef<HTMLElement>>('body');
  protected readonly skeletonRows = Array.from({ length: 12 }, (_, i) => i);

  protected query = signal('');
  protected queryCol = signal('');
  protected statusFilter = signal<string>('');
  protected sortKey = signal<string>('');
  protected sortDir = signal<1 | -1>(1);
  protected page = signal(0);
  protected pageSize = signal(50);
  protected selected = signal<Set<string>>(new Set());
  protected active = signal(0);
  protected density = signal<Density>(readPref('gridDensity', 'compact'));
  protected hidden = signal<Set<string>>(new Set());
  protected widths = signal<Record<string, number>>({});
  protected order = signal<string[]>([]);
  protected frozen = signal(true);
  protected showTotals = signal(true);
  protected groupKey = signal('');
  protected collapsed = signal<Set<string>>(new Set());
  protected filters = signal<ColumnFilter[]>([]);
  protected columnsMenu = signal(false);
  protected optionsMenu = signal(false);
  protected dragKey = signal('');

  /** Open column header menu, with a working copy of its filter. */
  protected headMenu = signal<{ col: ColumnDef; top: number; left: number } | null>(null);
  protected draftOp = signal<FilterOp>('contains');
  protected draftValue = signal('');
  protected draftValue2 = signal('');
  protected draftPicks = signal<Set<string>>(new Set());
  protected pickSearch = signal('');

  protected fmt = fmtCell;
  protected numeric = isNumeric;

  protected statusCol = computed(() => this.columns().find((c) => c.type === 'status' && c.key === 'status'));
  protected orderedCols = computed(() => {
    const cols = this.columns(); const o = this.order();
    if (!o.length) return cols;
    const pos = (k: string) => { const i = o.indexOf(k); return i < 0 ? o.length + cols.findIndex((c) => c.key === k) : i; };
    return [...cols].sort((a, b) => pos(a.key) - pos(b.key));
  });
  protected visibleCols = computed(() => this.orderedCols().filter((c) => !this.hidden().has(c.key)));
  protected groupCol = computed(() => this.columns().find((c) => c.key === this.groupKey()));

  protected statusCounts = computed(() => {
    const col = this.statusCol();
    if (!col) return [];
    const counts = new Map<string, number>();
    for (const r of this.rows()) counts.set(String(r[col.key]), (counts.get(String(r[col.key])) ?? 0) + 1);
    return (col.options ?? [...counts.keys()]).map((o) => ({ label: o, count: counts.get(o) ?? 0 })).filter((x) => x.count > 0);
  });

  protected filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const qc = this.queryCol();
    const st = this.statusFilter();
    const cols = this.columns();
    const searchCols = qc ? cols.filter((c) => c.key === qc) : cols;
    let rows = this.rows();
    if (st) rows = rows.filter((r) => String(r['status']) === st);
    for (const f of this.filters()) {
      const col = cols.find((c) => c.key === f.key);
      if (col) rows = rows.filter((r) => matches(r[f.key], col, f));
    }
    if (q) rows = rows.filter((r) => searchCols.some((c) => String(r[c.key] ?? '').toLowerCase().includes(q) || fmtCell(r[c.key], c.type).toLowerCase().includes(q)));
    const k = this.sortKey();
    const g = this.groupKey();
    if (k || g) {
      const col = cols.find((c) => c.key === k);
      const dir = this.sortDir();
      const num = col && isNumeric(col.type);
      const byGroup = (a: Row, b: Row) => (g ? String(a[g] ?? '').localeCompare(String(b[g] ?? ''), undefined, { numeric: true }) : 0);
      const bySort = (a: Row, b: Row) => (!k ? 0 : (num ? (Number(a[k]) - Number(b[k])) : String(a[k]).localeCompare(String(b[k]), undefined, { numeric: true })) * dir);
      rows = [...rows].sort((a, b) => byGroup(a, b) || bySort(a, b));
    }
    return rows;
  });

  /** Everything the grid draws, before paging: group headings and rows of open groups. */
  private items = computed<GridItem[]>(() => {
    const rows = this.filtered();
    const g = this.groupKey();
    if (!g) return rows.map((row) => ({ kind: 'row', row, ri: 0 }));
    const out: GridItem[] = [];
    const closed = this.collapsed();
    const sumCols = this.visibleCols().filter((c) => c.type === 'money');
    let i = 0;
    while (i < rows.length) {
      const key = String(rows[i][g] ?? '');
      let j = i;
      const sums: Record<string, number> = {};
      while (j < rows.length && String(rows[j][g] ?? '') === key) {
        for (const c of sumCols) sums[c.key] = (sums[c.key] ?? 0) + (Number(rows[j][c.key]) || 0);
        j++;
      }
      out.push({ kind: 'group', key, label: key || '(blank)', count: j - i, sums, collapsed: closed.has(key) });
      if (!closed.has(key)) for (let x = i; x < j; x++) out.push({ kind: 'row', row: rows[x], ri: 0 });
      i = j;
    }
    return out;
  });

  protected pageCount = computed(() => Math.max(1, Math.ceil(this.items().length / this.pageSize())));
  protected pageItems = computed<GridItem[]>(() => {
    let ri = 0;
    return this.items().slice(this.page() * this.pageSize(), (this.page() + 1) * this.pageSize())
      .map((it) => (it.kind === 'row' ? { ...it, ri: ri++ } : it));
  });
  protected pageRows = computed(() => this.pageItems().flatMap((it) => (it.kind === 'row' ? [it.row] : [])));
  protected rangeLabel = computed(() => {
    const n = this.filtered().length;
    if (!n) return '0 records';
    if (this.groupKey()) {
      const groups = this.items().filter((i) => i.kind === 'group').length;
      return `${n.toLocaleString()} records in ${groups} group${groups === 1 ? '' : 's'}`;
    }
    const a = this.page() * this.pageSize() + 1;
    return `${a.toLocaleString()}–${Math.min(n, a + this.pageSize() - 1).toLocaleString()} of ${n.toLocaleString()}`;
  });
  protected totals = computed(() => {
    const t: Record<string, number> = {};
    const sumTypes = this.advanced() ? ['money', 'number'] : ['money'];
    for (const c of this.visibleCols()) if (sumTypes.includes(c.type)) t[c.key] = this.filtered().reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
    return t;
  });
  protected hasTotals = computed(() => (this.advanced() ? this.showTotals() : Object.keys(this.totals()).length > 0));
  protected allOnPageSelected = computed(() => this.pageRows().length > 0 && this.pageRows().every((r) => this.selected().has(r._id)));
  protected someSelected = computed(() => this.selected().size > 0 && !this.allOnPageSelected());

  /** Chips describing the active column filters. */
  protected filterChips = computed(() => this.filters().map((f) => {
    const col = this.columns().find((c) => c.key === f.key);
    return { key: f.key, label: col?.label ?? f.key, text: describe(f, col) };
  }));
  protected filterKeys = computed(() => new Set(this.filters().map((f) => f.key)));

  /** Values offered in the header menu when a column has few distinct values. */
  protected pickValues = computed(() => {
    const m = this.headMenu();
    if (!m || !this.isPickColumn(m.col)) return [];
    const counts = new Map<string, number>();
    for (const r of this.rows()) { const v = String(r[m.col.key] ?? ''); counts.set(v, (counts.get(v) ?? 0) + 1); }
    const q = this.pickSearch().trim().toLowerCase();
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .filter(([v]) => !q || v.toLowerCase().includes(q)).map(([value, count]) => ({ value, count }));
  });
  protected menuOps = computed(() => {
    const c = this.headMenu()?.col;
    if (!c) return TEXT_OPS;
    return c.type === 'date' ? DATE_OPS : isNumeric(c.type) ? NUM_OPS : TEXT_OPS;
  });

  constructor() {
    // Restore per-grid layout (column widths, hidden columns, order, options).
    effect(() => {
      const id = this.gridId();
      const saved = readPref<Layout>(`grid.${id}`, {});
      this.widths.set(saved.w ?? {});
      this.hidden.set(new Set(saved.h ?? this.columns().filter((c) => c.hidden).map((c) => c.key)));
      this.order.set(saved.o ?? []);
      this.frozen.set(saved.f ?? true);
      this.showTotals.set(saved.t ?? true);
      this.groupKey.set(saved.g ?? '');
      this.query.set(''); this.queryCol.set(''); this.filters.set([]); this.collapsed.set(new Set());
      this.sortKey.set(''); this.page.set(0); this.selected.set(new Set()); this.active.set(0);
      this.closeMenus();
    });
    effect(() => this.statusFilter.set(this.initialStatus()));
    effect(() => { const q = this.initialQuery(); if (q) this.query.set(q); });
    effect(() => { if (this.embedded()) this.pageSize.set(10); });
    effect(() => writePref('gridDensity', this.density()));
    // Drop selections that no longer exist after deletes or reloads.
    effect(() => {
      const ids = new Set(this.rows().map((r) => r._id));
      const cur = untracked(this.selected);
      if ([...cur].some((id) => !ids.has(id))) this.selected.set(new Set([...cur].filter((id) => ids.has(id))));
    });
    // Reset paging when the result set changes shape.
    effect(() => { this.query(); this.queryCol(); this.statusFilter(); this.filters(); this.groupKey(); this.page.set(0); this.active.set(0); });
  }

  private persistLayout() {
    const layout: Layout = { w: this.widths(), h: [...this.hidden()] };
    if (this.advanced()) Object.assign(layout, { o: this.order(), f: this.frozen(), t: this.showTotals(), g: this.groupKey() });
    writePref(`grid.${this.gridId()}`, layout);
  }

  width(c: ColumnDef) { return this.widths()[c.key] ?? c.width ?? 150; }

  sortBy(c: ColumnDef) {
    if (this.sortKey() === c.key) {
      if (this.sortDir() === 1) this.sortDir.set(-1); else { this.sortKey.set(''); this.sortDir.set(1); }
    } else { this.sortKey.set(c.key); this.sortDir.set(1); }
  }
  setSort(c: ColumnDef, dir: 1 | -1) { this.sortKey.set(c.key); this.sortDir.set(dir); this.closeHeadMenu(); }
  ariaSort(c: ColumnDef) { return this.sortKey() !== c.key ? 'none' : this.sortDir() === 1 ? 'ascending' : 'descending'; }

  /* ---------------- column header menu ---------------- */
  isPickColumn(c: ColumnDef): boolean {
    if (c.type === 'status' || c.type === 'bool') return true;
    if (isNumeric(c.type) || c.type === 'date' || c.type === 'id') return false;
    const seen = new Set<string>();
    for (const r of this.rows()) { seen.add(String(r[c.key] ?? '')); if (seen.size > MAX_PICK_VALUES) return false; }
    return true;
  }

  headClick(e: MouseEvent, c: ColumnDef) {
    if (!this.advanced()) { this.sortBy(c); return; }
    const th = (e.currentTarget as HTMLElement).closest('th')!.getBoundingClientRect();
    const width = 280;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, th.left));
    this.openHeadMenu(c, th.bottom + 4, left);
  }

  private openHeadMenu(c: ColumnDef, top: number, left: number) {
    const f = this.filters().find((x) => x.key === c.key);
    const pick = this.isPickColumn(c);
    this.draftPicks.set(new Set(f?.op === 'in' ? f.values : []));
    this.draftOp.set(f && f.op !== 'in' ? f.op : (c.type === 'date' ? 'on' : isNumeric(c.type) ? 'eq' : pick ? 'in' : 'contains'));
    this.draftValue.set(f?.value ?? '');
    this.draftValue2.set(f?.value2 ?? '');
    this.pickSearch.set('');
    this.columnsMenu.set(false); this.optionsMenu.set(false);
    this.headMenu.set({ col: c, top, left });
    setTimeout(() => (document.querySelector('.head-menu input, .head-menu select') as HTMLElement | null)?.focus());
  }
  closeHeadMenu() { this.headMenu.set(null); }
  closeMenus() { this.headMenu.set(null); this.columnsMenu.set(false); this.optionsMenu.set(false); }

  togglePick(v: string) {
    const s = new Set(this.draftPicks());
    s.has(v) ? s.delete(v) : s.add(v);
    this.draftPicks.set(s);
  }
  pickAll(on: boolean) { this.draftPicks.set(on ? new Set(this.pickValues().map((p) => p.value)) : new Set()); }

  applyFilter() {
    const m = this.headMenu();
    if (!m) return;
    const key = m.col.key;
    let f: ColumnFilter | null = null;
    if (this.isPickColumn(m.col)) {
      const vals = [...this.draftPicks()];
      if (vals.length) f = { key, op: 'in', values: vals };
    } else if (this.draftValue().trim()) {
      f = { key, op: this.draftOp(), value: this.draftValue().trim(), value2: this.draftOp() === 'between' ? this.draftValue2().trim() : undefined };
      if (f.op === 'between' && !f.value2) f = { ...f, op: m.col.type === 'date' ? 'after' : 'gt' };
    }
    this.filters.update((list) => [...list.filter((x) => x.key !== key), ...(f ? [f] : [])]);
    this.closeHeadMenu();
  }
  clearFilter(key: string) {
    this.filters.update((list) => list.filter((x) => x.key !== key));
    if (this.headMenu()?.col.key === key) this.closeHeadMenu();
  }
  clearAllFilters() { this.filters.set([]); this.query.set(''); this.statusFilter.set(''); }

  groupBy(key: string) {
    this.groupKey.set(this.groupKey() === key ? '' : key);
    this.collapsed.set(new Set());
    this.persistLayout();
    this.closeHeadMenu();
  }
  toggleGroup(key: string) {
    const s = new Set(this.collapsed());
    s.has(key) ? s.delete(key) : s.add(key);
    this.collapsed.set(s);
  }
  collapseAll(on: boolean) {
    this.collapsed.set(on ? new Set(this.filtered().map((r) => String(r[this.groupKey()] ?? ''))) : new Set());
  }

  moveColumn(c: ColumnDef, by: -1 | 1) {
    const keys = this.orderedCols().map((x) => x.key);
    const vis = this.visibleCols().map((x) => x.key);
    const at = vis.indexOf(c.key); const target = vis[at + by];
    if (!target) return;
    const from = keys.indexOf(c.key); const to = keys.indexOf(target);
    keys.splice(from, 1); keys.splice(to, 0, c.key);
    this.order.set(keys);
    this.persistLayout();
    const m = this.headMenu();
    if (m) setTimeout(() => {
      const th = document.querySelector(`.grid th[data-col="${c.key}"]`)?.getBoundingClientRect();
      if (th) this.headMenu.set({ ...m, left: Math.max(8, Math.min(window.innerWidth - 288, th.left)) });
    });
  }
  canMove(c: ColumnDef, by: -1 | 1) { const vis = this.visibleCols(); const i = vis.findIndex((x) => x.key === c.key); return i + by >= 0 && i + by < vis.length; }
  hideColumn(c: ColumnDef) { this.toggleColumn(c); this.closeHeadMenu(); }

  /* Drag a header onto another to move it there. */
  dragStart(e: DragEvent, c: ColumnDef) {
    if (!this.advanced()) return;
    this.dragKey.set(c.key);
    e.dataTransfer?.setData('text/plain', c.key);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }
  dragOver(e: DragEvent) { if (this.dragKey()) e.preventDefault(); }
  drop(e: DragEvent, c: ColumnDef) {
    e.preventDefault();
    const from = this.dragKey(); this.dragKey.set('');
    if (!from || from === c.key) return;
    const keys = this.orderedCols().map((x) => x.key);
    keys.splice(keys.indexOf(from), 1);
    keys.splice(keys.indexOf(c.key), 0, from);
    this.order.set(keys);
    this.persistLayout();
  }

  /* ---------------- grid options ---------------- */
  setFrozen(on: boolean) { this.frozen.set(on); this.persistLayout(); }
  setTotals(on: boolean) { this.showTotals.set(on); this.persistLayout(); }
  resetLayout() {
    this.widths.set({}); this.order.set([]); this.frozen.set(true); this.showTotals.set(true); this.groupKey.set('');
    this.hidden.set(new Set(this.columns().filter((c) => c.hidden).map((c) => c.key)));
    writePref(`grid.${this.gridId()}`, {});
    this.optionsMenu.set(false);
  }

  /* ---------------- selection ---------------- */
  toggleRow(r: Row, ev?: Event) {
    ev?.stopPropagation();
    const s = new Set(this.selected());
    s.has(r._id) ? s.delete(r._id) : s.add(r._id);
    this.selected.set(s);
    this.selectionChange.emit([...s]);
  }
  toggleAll() {
    const s = new Set(this.selected());
    const all = this.allOnPageSelected();
    for (const r of this.pageRows()) all ? s.delete(r._id) : s.add(r._id);
    this.selected.set(s);
    this.selectionChange.emit([...s]);
  }
  clearSelection() { this.selected.set(new Set()); this.selectionChange.emit([]); }

  toggleColumn(c: ColumnDef) {
    const h = new Set(this.hidden());
    if (h.has(c.key)) h.delete(c.key); else if (this.visibleCols().length > 2) h.add(c.key);
    this.hidden.set(h);
    if (h.has(this.groupKey())) this.groupKey.set('');
    this.persistLayout();
  }

  setPage(p: number) { this.page.set(Math.max(0, Math.min(this.pageCount() - 1, p))); this.active.set(0); }

  /* ---------------- keyboard ---------------- */
  onKey(e: KeyboardEvent) {
    const n = this.pageRows().length;
    if (!n) return;
    const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 };
    if (e.key in moves) {
      e.preventDefault();
      this.active.set(Math.max(0, Math.min(n - 1, this.active() + moves[e.key])));
      this.scrollActive();
    } else if (e.key === 'Home') { e.preventDefault(); this.active.set(0); this.scrollActive(); }
    else if (e.key === 'End') { e.preventDefault(); this.active.set(n - 1); this.scrollActive(); }
    else if (e.key === ' ' && this.selectable()) { e.preventDefault(); this.toggleRow(this.pageRows()[this.active()]); }
    else if (e.key === 'Enter') { e.preventDefault(); this.open.emit(this.pageRows()[this.active()]); }
    else if (e.key === 'ArrowRight' && e.altKey) { e.preventDefault(); this.setPage(this.page() + 1); }
    else if (e.key === 'ArrowLeft' && e.altKey) { e.preventDefault(); this.setPage(this.page() - 1); }
  }
  private scrollActive() {
    queueMicrotask(() => this.body()?.nativeElement.querySelector(`[data-row="${this.active()}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  /* ---------------- column resize ---------------- */
  startResize(e: PointerEvent, c: ColumnDef) {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX; const start = this.width(c);
    const move = (ev: PointerEvent) => this.widths.update((w) => ({ ...w, [c.key]: Math.max(64, Math.min(520, start + ev.clientX - startX)) }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); this.persistLayout(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  resizeKey(e: KeyboardEvent, c: ColumnDef) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    this.widths.update((w) => ({ ...w, [c.key]: Math.max(64, Math.min(520, this.width(c) + (e.key === 'ArrowRight' ? 16 : -16))) }));
    this.persistLayout();
  }

  /* ---------------- export ---------------- */
  exportCsv() {
    const cols = this.visibleCols();
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [cols.map((c) => esc(c.label)).join(','), ...this.filtered().map((r) => cols.map((c) => esc(r[c.key])).join(','))];
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.gridId().replace(/\//g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

/** Whether a cell value passes a column filter. */
function matches(v: unknown, col: ColumnDef, f: ColumnFilter): boolean {
  const s = String(v ?? '');
  if (f.op === 'in') return !!f.values?.includes(s);
  const a = f.value ?? ''; const b = f.value2 ?? '';
  if (col.type === 'date') {
    const d = s.slice(0, 10);
    switch (f.op) {
      case 'on': return d === a;
      case 'after': return d > a;
      case 'before': return d < a;
      case 'between': return d >= a && d <= b;
      default: return true;
    }
  }
  if (isNumeric(col.type)) {
    const n = Number(v); const x = Number(a); const y = Number(b);
    switch (f.op) {
      case 'eq': return n === x;
      case 'gt': return n > x;
      case 'lt': return n < x;
      case 'between': return n >= Math.min(x, y) && n <= Math.max(x, y);
      default: return true;
    }
  }
  const t = s.toLowerCase(); const q = a.toLowerCase();
  switch (f.op) {
    case 'eq': return t === q;
    case 'begins': return t.startsWith(q);
    case 'notcontains': return !t.includes(q);
    default: return t.includes(q);
  }
}

/** Plain-language description of a filter for its chip, e.g. "is Item or Service". */
function describe(f: ColumnFilter, col?: ColumnDef): string {
  const show = (v?: string) => (col && v !== undefined ? fmtCell(col.type === 'date' || isNumeric(col.type) ? (isNumeric(col.type) ? Number(v) : v) : v, col.type) : v ?? '');
  if (f.op === 'in') {
    const v = f.values ?? [];
    return v.length <= 2 ? `is ${v.map((x) => x || '(blank)').join(' or ')}` : `is any of ${v.length} values`;
  }
  const label = [...TEXT_OPS, ...NUM_OPS, ...DATE_OPS].find((o) => o.op === f.op && (col?.type === 'date' ? DATE_OPS : col && isNumeric(col.type) ? NUM_OPS : TEXT_OPS).includes(o))?.label ?? f.op;
  return f.op === 'between' ? `${label} ${show(f.value)} and ${show(f.value2)}` : `${label} ${col && (col.type === 'date' || isNumeric(col.type)) ? show(f.value) : `“${f.value}”`}`;
}
