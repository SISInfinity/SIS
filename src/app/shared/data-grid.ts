import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { ColumnDef, Row } from '../core/models';
import { fmtCell, isNumeric } from '../core/format';
import { readPref, writePref } from '../core/storage';
import { IconComponent } from './icon';
import { StatusPillComponent } from './status-pill';

type Density = 'compact' | 'comfortable';

/**
 * Precision data grid: sort, quick search, status filter, column chooser and
 * resizing, row selection, totals, CSV export and full keyboard operation
 * (arrows / Home / End / PageUp / PageDown move, Space selects, Enter opens).
 */
@Component({
  selector: 'inf-data-grid',
  imports: [IconComponent, StatusPillComponent],
  templateUrl: './data-grid.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid-host' },
})
export class DataGridComponent {
  readonly gridId = input.required<string>();
  readonly columns = input.required<ColumnDef[]>();
  readonly rows = input<Row[]>([]);
  readonly loading = input(false);
  readonly noun = input('record');
  readonly initialStatus = input<string>('');
  readonly open = output<Row>();
  readonly selectionChange = output<string[]>();

  private body = viewChild<ElementRef<HTMLElement>>('body');
  protected readonly skeletonRows = Array.from({ length: 12 }, (_, i) => i);

  protected query = signal('');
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
  protected columnsMenu = signal(false);

  protected fmt = fmtCell;
  protected numeric = isNumeric;

  protected statusCol = computed(() => this.columns().find((c) => c.type === 'status' && c.key === 'status'));
  protected visibleCols = computed(() => this.columns().filter((c) => !this.hidden().has(c.key)));

  protected statusCounts = computed(() => {
    const col = this.statusCol();
    if (!col) return [];
    const counts = new Map<string, number>();
    for (const r of this.rows()) counts.set(String(r[col.key]), (counts.get(String(r[col.key])) ?? 0) + 1);
    return (col.options ?? [...counts.keys()]).map((o) => ({ label: o, count: counts.get(o) ?? 0 })).filter((x) => x.count > 0);
  });

  protected filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const st = this.statusFilter();
    const cols = this.columns();
    let rows = this.rows();
    if (st) rows = rows.filter((r) => String(r['status']) === st);
    if (q) rows = rows.filter((r) => cols.some((c) => String(r[c.key] ?? '').toLowerCase().includes(q) || fmtCell(r[c.key], c.type).toLowerCase().includes(q)));
    const k = this.sortKey();
    if (k) {
      const col = cols.find((c) => c.key === k);
      const dir = this.sortDir();
      const num = col && isNumeric(col.type);
      rows = [...rows].sort((a, b) => (num ? (Number(a[k]) - Number(b[k])) : String(a[k]).localeCompare(String(b[k]), undefined, { numeric: true })) * dir);
    }
    return rows;
  });

  protected pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  protected pageRows = computed(() => this.filtered().slice(this.page() * this.pageSize(), (this.page() + 1) * this.pageSize()));
  protected rangeLabel = computed(() => {
    const n = this.filtered().length;
    if (!n) return '0 records';
    const a = this.page() * this.pageSize() + 1;
    return `${a.toLocaleString()}–${Math.min(n, a + this.pageSize() - 1).toLocaleString()} of ${n.toLocaleString()}`;
  });
  protected totals = computed(() => {
    const t: Record<string, number> = {};
    for (const c of this.visibleCols()) if (c.type === 'money') t[c.key] = this.filtered().reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
    return t;
  });
  protected hasTotals = computed(() => Object.keys(this.totals()).length > 0);
  protected allOnPageSelected = computed(() => this.pageRows().length > 0 && this.pageRows().every((r) => this.selected().has(r._id)));
  protected someSelected = computed(() => this.selected().size > 0 && !this.allOnPageSelected());

  constructor() {
    // Restore per-grid layout (column widths, hidden columns).
    effect(() => {
      const id = this.gridId();
      const saved = readPref<{ w?: Record<string, number>; h?: string[] }>(`grid.${id}`, {});
      this.widths.set(saved.w ?? {});
      this.hidden.set(new Set(saved.h ?? this.columns().filter((c) => c.hidden).map((c) => c.key)));
      this.query.set(''); this.sortKey.set(''); this.page.set(0); this.selected.set(new Set()); this.active.set(0);
    });
    effect(() => this.statusFilter.set(this.initialStatus()));
    effect(() => writePref('gridDensity', this.density()));
    // Drop selections that no longer exist after deletes or reloads.
    effect(() => {
      const ids = new Set(this.rows().map((r) => r._id));
      const cur = untracked(this.selected);
      if ([...cur].some((id) => !ids.has(id))) this.selected.set(new Set([...cur].filter((id) => ids.has(id))));
    });
    // Reset paging when the result set changes shape.
    effect(() => { this.query(); this.statusFilter(); this.page.set(0); this.active.set(0); });
  }

  private persistLayout() {
    writePref(`grid.${this.gridId()}`, { w: this.widths(), h: [...this.hidden()] });
  }

  width(c: ColumnDef) { return this.widths()[c.key] ?? c.width ?? 150; }

  sortBy(c: ColumnDef) {
    if (this.sortKey() === c.key) {
      if (this.sortDir() === 1) this.sortDir.set(-1); else { this.sortKey.set(''); this.sortDir.set(1); }
    } else { this.sortKey.set(c.key); this.sortDir.set(1); }
  }
  ariaSort(c: ColumnDef) { return this.sortKey() !== c.key ? 'none' : this.sortDir() === 1 ? 'ascending' : 'descending'; }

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
    else if (e.key === ' ') { e.preventDefault(); this.toggleRow(this.pageRows()[this.active()]); }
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
