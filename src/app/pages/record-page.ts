import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../core/api.service';
import { BreadcrumbService, pageTrail } from '../core/breadcrumb.service';
import { DataService } from '../core/data.service';
import { PermissionsService } from '../core/permissions.service';
import { fmtCell } from '../core/format';
import { ColumnDef, PageDef, PaneAction, RelatedGrid, Row } from '../core/models';
import { releaseMessage, releaseProducts } from '../core/page-actions';
import { ReleasedProductService } from '../core/released-product.service';
import { MODULE_MAP, pageIcon } from '../core/registry';
import { copyLink, defaultPane } from '../core/default-pane';
import { PinService, trackHeight } from '../core/pin.service';
import { ToastService } from '../core/toast.service';
import { WorkbenchService, destinationFor } from '../core/workbench.service';
import { ActionPaneComponent, PaneContext, type PinOption } from '../shared/action-pane';
import { DataGridComponent } from '../shared/data-grid';
import { IconComponent } from '../shared/icon';
import { Crumb, PageHeaderComponent } from '../shared/page-header';
import { StatusPillComponent } from '../shared/status-pill';

interface Section { name: string; cols: ColumnDef[]; }
interface RelatedView extends RelatedGrid { def: PageDef; columns: ColumnDef[]; rows: Row[]; }

/** Record form: header, collapsible sections, validation, keyboard save. */
@Component({
  selector: 'inf-record-page',
  imports: [ReactiveFormsModule, RouterLink, IconComponent, PageHeaderComponent, StatusPillComponent, DataGridComponent, ActionPaneComponent],
  templateUrl: './record-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKey($event)' },
})
export class RecordPage {
  readonly moduleId = input.required<string>();
  readonly pageId = input.required<string>();
  readonly recordId = input.required<string>();

  private data = inject(DataService);
  private released = inject(ReleasedProductService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private titleSvc = inject(Title);
  private trail = inject(BreadcrumbService);
  private perms = inject(PermissionsService);
  protected canChange = computed(() => this.perms.canChange(this.moduleId(), this.pageId()));
  private wb = inject(WorkbenchService);
  /** Pinned header and record details (shared by every master and transaction record). */
  protected pins = inject(PinService);
  private pinState = this.pins.for('pages', () => false);
  protected pinned = this.pinState.header;
  protected itemsPinned = this.pinState.items;
  /** Expand all / Collapse all (icon in the tab row). */
  private allNames = computed(() => [...this.sections().map((x) => x.name), ...this.related().map((g) => 'rel:' + g.page)]);
  protected allOpen = computed(() => this.allNames().every((n) => !this.collapsed().has(n)));
  toggleAll() { this.collapsed.set(this.allOpen() ? new Set(this.allNames()) : new Set()); }
  protected pinOptions = computed<PinOption[]>(() => {
    const noun = this.page()?.noun ?? 'record';
    return [
      { id: 'header', label: 'Header', hint: 'The command bar and tabs stay on top while you scroll.', on: this.pinned() },
      { id: 'items', label: noun.charAt(0).toUpperCase() + noun.slice(1) + ' details', hint: 'Number, name, status and key values stay under the header.', on: this.itemsPinned() },
    ];
  });
  pinToggle(id: string) { if (id === 'header') this.pins.toggleHeader('pages', false); else this.pins.toggleItems('pages', false, this.page()?.noun); }
  protected apH = signal(0);
  private paneEl = viewChild(ActionPaneComponent, { read: ElementRef });

  protected mod = computed(() => MODULE_MAP.get(this.moduleId()));
  protected page = computed(() => this.mod()?.pages.find((p) => p.id === this.pageId()));
  protected isNew = computed(() => this.recordId() === 'new');
  protected record = signal<Row | null>(null);
  protected loading = signal(true);
  protected missing = signal(false);
  protected saving = signal(false);
  protected submitted = signal(false);
  protected confirmLeave = signal(false);
  protected savedAt = signal<string>('');
  protected collapsed = signal<Set<string>>(new Set());
  protected form = new FormGroup<Record<string, FormControl>>({});
  protected dirty = signal(false);
  /** Current form values, kept as a signal so the header strip updates while typing. */
  protected values = signal<Record<string, unknown>>({});

  /** Main commands, always visible at the start of the action pane. */
  protected readonly quick: PaneAction[] = [
    { label: 'Save', icon: 'save', run: 'save', changes: true, primary: true },
    { label: 'New', icon: 'plus', run: 'new', changes: true },
    { label: 'Delete', icon: 'trash', run: 'delete', needsRecord: true, changes: true, danger: true },
    { label: 'Close', icon: 'x', run: 'close' },
  ];
  /** The page's own action pane, or the standard one built from its module. */
  protected pane = computed(() => { const m = this.mod(); const p = this.page(); return p?.actionPane ?? (m && p ? defaultPane(m, p) : []); });
  protected icon = computed(() => { const p = this.page(); return p ? pageIcon(p) : 'file'; });
  protected paneContext = computed<PaneContext>(() => ({ mode: 'record', records: this.isNew() ? 0 : 1, canChange: this.canChange(), busy: this.loading() || this.saving() }));
  /** Header strip: the page's chosen fields with their current values. */
  protected headerFields = computed(() => {
    const p = this.page(); const v = this.values();
    if (!p) return [];
    // Pages without chosen header fields show their first few values, so the summary is never empty.
    const keys = p.headerFields ?? p.columns.filter((c) => c.key !== p.titleKey && c.key !== this.idKey() && c.type !== 'status').slice(0, 6).map((c) => c.key);
    return keys.flatMap((k) => {
      const c = p.columns.find((x) => x.key === k);
      return c ? [{ key: k, label: c.label, type: c.type, value: v[k] }] : [];
    });
  });
  protected fmt = fmtCell;

  protected sections = computed<Section[]>(() => {
    const p = this.page();
    if (!p) return [];
    const map = new Map<string, ColumnDef[]>();
    for (const c of p.columns) {
      const s = c.section ?? 'General';
      if (!map.has(s)) map.set(s, []);
      map.get(s)!.push(c);
    }
    const general = map.get('General') ?? [];
    map.delete('General');
    return [{ name: 'General', cols: general }, ...[...map.entries()].map(([name, cols]) => ({ name, cols }))];
  });

  protected statusKey = computed(() => this.page()?.columns.find((c) => c.type === 'status' && c.key === 'status')?.key);
  protected idKey = computed(() => this.page()?.columns[0].key ?? 'id');
  protected heading = computed(() => {
    const r = this.record(); const p = this.page();
    if (!p) return '';
    if (this.isNew()) return `New ${p.noun}`;
    return String(r?.[p.titleKey] || r?.[this.idKey()] || '');
  });
  protected crumbs = computed<Crumb[]>(() => {
    const m = this.mod(); const p = this.page();
    if (!m || !p) return [];
    return [
      ...pageTrail(m, p, true),
      { label: this.isNew() ? 'New' : String(this.record()?.[this.idKey()] ?? this.recordId()) },
    ];
  });
  protected dest = computed(() => this.isNew() ? null : destinationFor(['m', this.moduleId(), this.pageId(), this.recordId()], String(this.record()?.[this.page()?.titleKey ?? ''] ?? '')));

  constructor() {
    const destroy = inject(DestroyRef);
    trackHeight(() => this.paneEl()?.nativeElement as HTMLElement | undefined, (h) => this.apH.set(h), (fn) => destroy.onDestroy(fn));
    effect(() => {
      const m = this.moduleId(); const p = this.pageId(); const id = this.recordId();
      if (!this.page()) { this.loading.set(false); this.missing.set(true); return; }
      this.loading.set(true); this.missing.set(false); this.submitted.set(false); this.confirmLeave.set(false); this.savedAt.set('');
      const load = (id === 'new' ? this.data.loadBlank(m, p) : this.data.loadRecord(m, p, id)).catch((e) => { this.toast.show(e.message, 'danger'); return undefined; });
      load.then((row) => {
        if (this.recordId() !== id) return;
        if (!row) { this.missing.set(true); this.loading.set(false); this.trail.set([{ label: 'Home', route: ['/'] }, { label: 'Record not found' }]); return; }
        this.bind(row);
        this.loading.set(false);
        this.titleSvc.setTitle(`${this.heading()} | SIS Infinity`);
        const d = this.dest();
        if (d) this.wb.visit(d);
      });
    });
  }

  private bind(row: Row) {
    this.record.set(row);
    const controls: Record<string, FormControl> = {};
    for (const c of this.page()!.columns) {
      const v = [];
      if (c.required) v.push(Validators.required);
      if (c.type === 'money' || c.type === 'number') v.push(Validators.min(0));
      if (c.type === 'percent') { v.push(Validators.min(0), Validators.max(100)); }
      controls[c.key] = new FormControl({ value: row[c.key] ?? '', disabled: !!c.readonly || c.type === 'id' || !this.canChange() }, v);
    }
    this.form = new FormGroup(controls);
    this.dirty.set(false);
    this.values.set(this.form.getRawValue());
    this.form.valueChanges.subscribe(() => { this.dirty.set(this.form.dirty); this.values.set(this.form.getRawValue()); });
  }

  /** Rows from related pages that belong to this record (e.g. a product's BOMs), each shown in its own grid. */
  protected related = computed<RelatedView[]>(() => {
    const p = this.page(); const m = this.mod(); const r = this.record();
    if (!p?.related || !m || !r || this.isNew()) return [];
    return p.related.flatMap((g) => {
      const def = m.pages.find((x) => x.id === g.page);
      if (!def) return [];
      const v = String(r[g.match] ?? '');
      return [{ ...g, def, columns: def.columns.filter((c) => !g.omit?.includes(c.key)), rows: this.data.rows(m.id, g.page).filter((x) => String(x[g.key] ?? '') === v) }];
    });
  });
  openRelated(g: RelatedView, row: Row) { this.router.navigate(['/m', this.moduleId(), g.page, row._id]); }

  isOpen(s: string) { return !this.collapsed().has(s); }
  toggle(s: string) { const n = new Set(this.collapsed()); n.has(s) ? n.delete(s) : n.add(s); this.collapsed.set(n); }
  summary(s: Section) {
    return s.cols.slice(0, 3).map((c) => fmtCell(this.form.getRawValue()[c.key], c.type)).filter(Boolean).join(', ');
  }
  inputType(c: ColumnDef) { return c.type === 'date' ? 'date' : c.type === 'money' || c.type === 'number' || c.type === 'percent' ? 'number' : 'text'; }
  invalid(c: ColumnDef) { const ctl = this.form.controls[c.key]; return !!ctl && ctl.invalid && (ctl.touched || this.submitted()); }
  errorText(c: ColumnDef) {
    const e = this.form.controls[c.key]?.errors ?? {};
    if (e['required']) return `${c.label} is required.`;
    if (e['min']) return `${c.label} can't be negative.`;
    if (e['max']) return `${c.label} can't exceed 100.`;
    if (e['server']) return String(e['server']);
    return '';
  }

  save(close = false) {
    if (!this.canChange()) { this.toast.show('Only a Super Admin can make changes here.', 'danger'); return; }
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      // Expand any section containing an error and focus the first invalid field.
      const bad = this.sections().filter((s) => s.cols.some((c) => this.form.controls[c.key]?.invalid)).map((s) => s.name);
      this.collapsed.update((set) => { const n = new Set(set); bad.forEach((b) => n.delete(b)); return n; });
      setTimeout(() => document.querySelector<HTMLElement>('.field.invalid input, .field.invalid select')?.focus());
      this.toast.show('Fix the highlighted fields before saving.', 'danger');
      return;
    }
    const raw = this.form.getRawValue();
    const row: Row = { ...this.record()!, ...raw };
    for (const c of this.page()!.columns) if (['money', 'number', 'percent'].includes(c.type)) row[c.key] = Number(row[c.key]) || 0;
    row._id = String(row[this.idKey()]);
    this.saving.set(true);
    this.data.save(this.moduleId(), this.pageId(), row).then((saved) => {
      this.saving.set(false);
      const wasNew = this.isNew();
      this.toast.show(`${wasNew ? 'Created' : 'Saved'} ${this.page()!.noun} ${saved[this.idKey()]}.`);
      this.form.markAsPristine(); this.dirty.set(false); this.confirmLeave.set(false);
      this.savedAt.set(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
      if (close) this.router.navigate(['/m', this.moduleId(), this.pageId()]);
      else if (wasNew) this.router.navigate(['/m', this.moduleId(), this.pageId(), saved._id], { replaceUrl: true });
      else this.record.set(saved);
    }, (e: ApiError) => {
      this.saving.set(false);
      // Show the server's per-field messages on the fields themselves.
      for (const [k, msg] of Object.entries(e.fields ?? {})) { const ctl = this.form.controls[k]; if (ctl) { ctl.setErrors({ server: msg }); ctl.markAsTouched(); } }
      this.toast.show(e.message, 'danger', e.status === 409 ? { label: 'Reload', run: () => this.data.loadRecord(this.moduleId(), this.pageId(), this.recordId()).then((r) => r && this.bind(r)) } : undefined);
    });
  }

  remove() {
    if (!this.canChange()) return;
    const r = this.record();
    if (!r) return;
    this.data.remove(this.moduleId(), this.pageId(), [r._id]).then(() => {
      this.toast.show(`Deleted ${this.page()!.noun} ${r[this.idKey()]}.`, 'success', {
        label: 'Undo', run: () => this.data.restore(this.moduleId(), this.pageId(), [r]).then(() => this.router.navigate(['/m', this.moduleId(), this.pageId(), r._id]), (e) => this.toast.show(e.message, 'danger')),
      });
      this.router.navigate(['/m', this.moduleId(), this.pageId()]);
    }, (e: ApiError) => this.toast.show(e.message, 'danger'));
  }

  /** Commands from the action pane. */
  async run(a: PaneAction) {
    if (a.go) { this.router.navigate(['/m', this.moduleId(), a.go]); return; }
    switch (a.run) {
      case 'save': this.save(); break;
      case 'new': this.router.navigate(['/m', this.moduleId(), this.pageId(), 'new']); break;
      case 'delete': this.remove(); break;
      case 'close': this.close(); break;
      case 'expand': this.collapsed.set(new Set()); break;
      case 'collapse': this.collapsed.set(new Set([...this.sections().map((x) => x.name), ...this.related().map((g) => 'rel:' + g.page)])); break;
      case 'favorite': { const d = this.dest(); if (d) { this.wb.toggleFavorite(d); this.toast.show(this.wb.isFavorite(d.key) ? 'Added to favorites.' : 'Removed from favorites.'); } break; }
      case 'copy-link': copyLink((m) => this.toast.show(m)); break;
      case 'print': window.print(); break;
      case 'pin': this.pins.toggleHeader('pages', false); break;
      case 'pin-items': this.pins.toggleItems('pages', false, this.page()?.noun); break;
      case 'refresh':
        if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
        this.data.loadRecord(this.moduleId(), this.pageId(), this.recordId()).then((r) => r && this.bind(r));
        break;
      case 'release': {
        const r = this.record();
        if (!r || this.isNew() || !this.canChange()) return;
        const res = await releaseProducts(this.data, [{ ...r, ...this.form.getRawValue() } as Row], 'AE01', this.released).catch((e) => { this.toast.show(e.message, 'danger'); return null; });
        if (!res) return;
        this.toast.show(releaseMessage(res), res.released ? 'success' : 'info',
          res.released ? { label: 'Open', run: () => this.router.navigate(['/m', this.moduleId(), 'released-products']) } : undefined);
        break;
      }
    }
  }

  close() {
    if (this.dirty()) { this.confirmLeave.set(true); return; }
    this.router.navigate(['/m', this.moduleId(), this.pageId()]);
  }
  discard() { this.dirty.set(false); this.confirmLeave.set(false); this.router.navigate(['/m', this.moduleId(), this.pageId()]); }

  onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); }
    else if (e.key === 'Escape' && !(e.target as HTMLElement).matches('select')) { this.close(); }
  }
}
