import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { BreadcrumbService, pageTrail } from '../../core/breadcrumb.service';
import { fmtDate } from '../../core/format';
import { PermissionsService } from '../../core/permissions.service';
import {
  CERT_TYPES, DOC_TYPES, FIELDS, type FieldDef, GRIDS, type GridDef, PACK_LEVELS, type ReleasedProduct, SECTIONS, type SectionId,
  VARIANT_STATUS, applyCategoryDefaults, getVal, setVal, variantCode, variantName,
} from '../../core/product-data';
import {
  ATTRIBUTE_SETS, BOMS, COMPANIES, COUNTRIES, CURRENCIES, DG_CODES, DIMENSION_VALUES, HS_CODES, ITEM_CATEGORIES, ITEM_CATEGORY_MAP, LISTS, LOCATIONS,
  type ListName, TAX_GROUPS, UOMS, VARIANT_DIMENSIONS, type VariantDimension, VENDORS, WAREHOUSES, companyFacts, dimsOfGroup, leaves, lookup, sitesOf,
} from '../../core/product-masters';
import {
  ALLOWED_TRANSACTIONS, type Action, type ProductRef, TRANSITIONS, completeness, gridShown, gtinValid, isReleased, lockReason, normalize,
  parseReleaseId, productProblems, required, sectionShown, shown, templateOf, transitionsFor,
} from '../../core/product-rules';
import { type PendingDoc, ProductError, type ReleasedSummary, ReleasedProductService } from '../../core/released-product.service';
import { MODULE_MAP, TODAY, findPage } from '../../core/registry';
import { ColumnDef, Row } from '../../core/models';
import { DataGridComponent } from '../../shared/data-grid';
import { ActionPaneComponent, type PaneContext } from '../../shared/action-pane';
import { PinService, trackHeight } from '../../core/pin.service';
import type { PaneAction, PaneTab } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { WorkbenchService, destinationFor } from '../../core/workbench.service';
import { IconComponent } from '../../shared/icon';
import { StatusPillComponent } from '../../shared/status-pill';
import { type Opt, ProductFieldComponent } from './product-field';

const MOD = 'product-management';
const PAGE = 'released-products';
/** Which section an error key belongs to. */
function sectionOfKey(key: string): SectionId {
  const base = key.split(/[.@]/)[0];
  const f = FIELDS.find((x) => x.key === base);
  if (f) return f.section;
  return GRIDS.find((g) => g.key === base)?.section ?? 'general';
}

const D = { k: 'derived' } as const;
/** Major fields in the product list; the rest can be added from the column chooser. */
const LIST_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Product number', type: 'id', gen: D, width: 145 },
  { key: 'name', label: 'Product name', type: 'text', gen: D, width: 230 },
  { key: 'itemCategory', label: 'Category', type: 'text', gen: D, width: 150 },
  { key: 'type', label: 'Product type', type: 'text', gen: D, width: 120 },
  { key: 'category', label: 'Primary category', type: 'text', gen: D, width: 170 },
  { key: 'brand', label: 'Brand', type: 'text', gen: D, width: 130 },
  { key: 'baseUom', label: 'Base UoM', type: 'text', gen: D, width: 90 },
  { key: 'gtin', label: 'Primary GTIN', type: 'text', gen: D, width: 140 },
  { key: 'price', label: 'Sales price', type: 'money', gen: D, width: 120 },
  { key: 'currency', label: 'Currency', type: 'text', gen: D, width: 84 },
  { key: 'purchPrice', label: 'Purchase price', type: 'money', gen: D, width: 130, hidden: true },
  { key: 'vendor', label: 'Primary vendor', type: 'text', gen: D, width: 190 },
  { key: 'stocked', label: 'Stocked', type: 'bool', gen: D, width: 90 },
  { key: 'status', label: 'Lifecycle status', type: 'status', gen: D, width: 140, options: ['Draft', 'In Review', 'Active', 'Phase-Out', 'Blocked', 'Obsolete', 'Archived'] },
  { key: 'completeness', label: 'Completeness', type: 'percent', gen: D, width: 120 },
  { key: 'releasedTo', label: 'Released to', type: 'text', gen: D, width: 150, hidden: true },
  { key: 'modified', label: 'Last changed', type: 'date', gen: D, width: 118, hidden: true },
];

/**
 * Action pane tabs. Commands:
 *  - run 'section:<id>' / 'grid:<section>:<key>' jump to part of the form (record only)
 *  - go '<module>/<page>' opens a list; '|product' or '|vendor' filters it by the open product's name or primary vendor
 *  - run '<command>' for the page's own commands (edit, release, workflow ...)
 */
const R = 'record' as const;
const PANE_TABS: PaneTab[] = [
  { name: 'Product', groups: [
    { name: 'Maintain', actions: [
      { label: 'Edit', icon: 'edit', run: 'edit', on: R, changes: true, needsRecord: true },
      { label: 'Release to company', icon: 'send', run: 'release', on: R, changes: true, needsRecord: true },
      { label: 'Delete draft', icon: 'trash', run: 'delete', on: R, changes: true, needsRecord: true, danger: true },
    ] },
    { name: 'Details', actions: [
      { label: 'General', icon: 'file', run: 'section:general', on: R },
      { label: 'Classification', icon: 'tag', run: 'section:classification', on: R },
      { label: 'Units & physical', icon: 'ruler', run: 'section:units', on: R },
      { label: 'Variants', icon: 'grid', run: 'section:variants', on: R },
    ] },
    { name: 'Related', actions: [
      { label: 'Global products', icon: 'boxes', go: 'product-management/products|product' },
      { label: 'Category assignments', icon: 'tag', go: 'product-management/products-by-category|product' },
      { label: 'Products report', icon: 'inquiry', go: 'product-management/products-report|product' },
    ] },
  ] },
  { name: 'Purchase', groups: [
    { name: 'Setup', actions: [
      { label: 'Procurement settings', icon: 'cart', run: 'section:procurement', on: R },
      { label: 'Approved vendors', icon: 'people', run: 'grid:procurement:vendors', on: R },
    ] },
    { name: 'Orders', actions: [
      { label: 'Purchase orders', icon: 'cart', go: 'procurement/purchase-orders|vendor' },
      { label: 'Requisitions', icon: 'file', go: 'procurement/requisitions' },
      { label: 'Requests for quotation', icon: 'send', go: 'procurement/rfqs' },
      { label: 'Purchase agreements', icon: 'briefcase', go: 'procurement/agreements|vendor' },
    ] },
    { name: 'Vendor', actions: [
      { label: 'Primary vendor', icon: 'building', go: 'accounts-payable/vendors|vendor' },
      { label: 'Vendor invoices', icon: 'ledger', go: 'accounts-payable/vendor-invoices|vendor' },
    ] },
  ] },
  { name: 'Sell', groups: [
    { name: 'Setup', actions: [{ label: 'Sales settings', icon: 'tag', run: 'section:sales', on: R }] },
    { name: 'Orders', actions: [
      { label: 'Sales orders', icon: 'trend', go: 'sales-and-distribution/sales-orders' },
      { label: 'Quotations', icon: 'file', go: 'sales-and-distribution/quotations' },
      { label: 'Deliveries', icon: 'truck', go: 'sales-and-distribution/deliveries' },
      { label: 'Returns', icon: 'refresh', go: 'sales-and-distribution/returns' },
    ] },
    { name: 'Channels', actions: [
      { label: 'Online orders', icon: 'portal', go: 'retail-and-commerce/online-orders' },
      { label: 'Promotions', icon: 'percent', go: 'retail-and-commerce/promotions' },
    ] },
  ] },
  { name: 'Inventory', groups: [
    { name: 'Setup', actions: [{ label: 'Inventory settings', icon: 'warehouse', run: 'section:inventory', on: R }] },
    { name: 'Stock', actions: [
      { label: 'On-hand', icon: 'boxes', go: 'inventory-management/on-hand|product' },
      { label: 'Movements', icon: 'history', go: 'inventory-management/movements|product' },
      { label: 'Transfer orders', icon: 'truck', go: 'inventory-management/transfer-orders' },
      { label: 'Counts', icon: 'log', go: 'inventory-management/counts' },
    ] },
    { name: 'Warehouse and quality', actions: [
      { label: 'Warehouse work', icon: 'warehouse', go: 'warehouse-management/warehouse-work' },
      { label: 'Quality orders', icon: 'badge', go: 'quality-control/quality-orders|product' },
    ] },
  ] },
  { name: 'Manufacturing', groups: [
    { name: 'Setup', actions: [{ label: 'Manufacturing settings', icon: 'factory', run: 'section:manufacturing', on: R }] },
    { name: 'Engineer', actions: [
      { label: 'Bills of materials', icon: 'layers', go: 'product-management/bom-mapping|product' },
      { label: 'Product operations', icon: 'mapping', go: 'product-management/product-operations|product' },
      { label: 'Routes', icon: 'endpoint', go: 'production-control/routes|product' },
    ] },
    { name: 'Production', actions: [
      { label: 'Production orders', icon: 'factory', go: 'production-control/production-orders|product' },
      { label: 'Work centers', icon: 'settings', go: 'production-control/work-centers' },
    ] },
  ] },
  { name: 'Plan', groups: [
    { name: 'Setup', actions: [{ label: 'Costing & planning', icon: 'sliders', run: 'section:costing', on: R }] },
    { name: 'Supply', actions: [
      { label: 'Production orders', icon: 'factory', go: 'production-control/production-orders|product' },
      { label: 'Requisitions', icon: 'file', go: 'procurement/requisitions' },
      { label: 'Transfer orders', icon: 'truck', go: 'inventory-management/transfer-orders' },
    ] },
    { name: 'Stock', actions: [{ label: 'On-hand', icon: 'boxes', go: 'inventory-management/on-hand|product' }] },
  ] },
  { name: 'General', groups: [
    { name: 'Lifecycle', actions: [] },
    { name: 'Data', actions: [
      { label: 'Missing fields', icon: 'alert', run: 'missing', on: R },
      { label: 'Lifecycle & workflow', icon: 'history', run: 'section:lifecycle', on: R },
      { label: 'Attachments', icon: 'upload', run: 'grid:lifecycle:docs', on: R },
    ] },
  ] },
  { name: 'Setup', groups: [
    { name: 'Product', actions: [
      { label: 'Categories', icon: 'tag', go: 'product-management/categories' },
      { label: 'Category hierarchies', icon: 'hierarchy', go: 'product-management/category-hierarchies' },
      { label: 'Lifecycle states', icon: 'refresh', go: 'product-management/lifecycle-states' },
      { label: 'Relationship types', icon: 'endpoint', go: 'product-management/relationship-types' },
    ] },
    { name: 'Units and dimensions', actions: [
      { label: 'Units', icon: 'ruler', go: 'product-management/units' },
      { label: 'Unit mapping', icon: 'mapping', go: 'product-management/unit-mapping' },
      { label: 'Storage dimensions', icon: 'warehouse', go: 'product-management/storage-dimensions' },
      { label: 'Tracking dimensions', icon: 'badge', go: 'product-management/tracking-dimensions' },
    ] },
    { name: 'Parameters', actions: [
      { label: 'Configuration', icon: 'sliders', go: 'product-management/pim-parameters' },
      { label: 'Authorization process', icon: 'shield', go: 'product-management/authorization-process' },
    ] },
  ] },
  { name: 'Options', groups: [
    { name: 'Page', actions: [
      { label: 'Refresh', icon: 'refresh', run: 'refresh' },
    ] },
    { name: 'Share', actions: [
      { label: 'Copy link', icon: 'endpoint', run: 'copy-link', on: R },
      { label: 'Print', icon: 'file', run: 'print', on: R },
    ] },
    { name: 'Record', actions: [{ label: 'Audit details', icon: 'history', run: 'grid:lifecycle:createdAt', on: R }] },
  ] },
];

interface DialogState { action: Action; label: string; reason: string; effectiveDate: string; replacedById: number | null; needsReason: boolean; busy: boolean; error: string }

/**
 * Released Products: list and details of products released to a company, with ten sections of global,
 * company values, child grids, completeness and the lifecycle workflow.
 */
@Component({
  selector: 'inf-released-products-page',
  imports: [IconComponent, StatusPillComponent, ProductFieldComponent, DataGridComponent, ActionPaneComponent],
  templateUrl: './released-products-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
})
export class ReleasedProductsPage {
  readonly recordId = input<string | undefined>();

  private svc = inject(ReleasedProductService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private titleSvc = inject(Title);
  private wb = inject(WorkbenchService);
  private session = inject(SessionService);
  private perms = inject(PermissionsService);
  protected canChange = computed(() => this.perms.canChange(MOD, PAGE));
  protected role = computed(() => this.session.user().roleKey);

  protected readonly docTypes = DOC_TYPES;
  protected readonly certTypes = CERT_TYPES;
  protected readonly packLevels = PACK_LEVELS;
  protected readonly variantStatuses = VARIANT_STATUS;
  protected readonly currencies = CURRENCIES;
  protected readonly vendors = VENDORS;
  protected readonly uoms = UOMS;

  /* ---------------- context ---------------- */
  private defaultCompany = this.session.companyCode();
  protected parsed = computed(() => (this.recordId() ? parseReleaseId(this.recordId()!) : null));
  /** Shared with the service so the choice survives moving between the list and record URLs (separate routes). */
  protected company = this.svc.company;

  /* ---------------- list ---------------- */
  protected rows = signal<ReleasedSummary[]>([]);
  protected loading = signal(true);
  /** The product list shows until a product is opened (or a new one started). */
  protected listMode = computed(() => !this.recordId() && !this.isNew());
  protected readonly columns = LIST_COLUMNS;
  /** List rows with names for the lookups, for the grid. */
  protected listRows = computed<Row[]>(() => this.rows().map((r) => ({
    _id: r.code, code: r.code, name: r.name, itemCategory: ITEM_CATEGORY_MAP.get(r.itemCategory)?.name ?? r.itemCategory,
    type: r.variantMaster ? `${r.type} · variants` : r.type, category: lookup(r.categoryId)?.name ?? '', brand: lookup(r.brandId)?.name ?? '',
    baseUom: r.baseUom, gtin: r.gtin, price: r.price ?? '', currency: r.price != null ? r.currency : '', purchPrice: r.purchPrice ?? '',
    vendor: lookup(r.vendorId)?.name ?? '', stocked: r.stocked, status: r.scheduledStatus ? `${r.status}` : r.status, completeness: r.completeness,
    releasedTo: (r.releasedTo ?? []).join(', '), modified: (r.modifiedAt ?? '').slice(0, 10),
  }) as unknown as Row));
  /** Position of the open product in the list, for previous / next. */
  protected position = computed(() => { const i = this.rows().findIndex((r) => r.code === this.selectedCode()); return { i, n: this.rows().length }; });
  protected selectedCode = computed(() => this.parsed()?.code ?? '');
  protected refs = signal<ProductRef[]>([]);

  /* ---------------- record ---------------- */
  protected draft = signal<ReleasedProduct | null>(null);
  protected original = signal('');
  protected editing = signal(false);
  protected isNew = signal(false);
  protected saving = signal(false);
  protected submitted = signal(false);
  protected open = signal<Set<SectionId>>(new Set(['general']));
  protected pending = signal<string | null>(null);
  protected tick = signal(0);
  protected serverErrors = signal<Record<string, string>>({});
  protected imageUrl = signal('');
  protected pendingImage = signal<File | null | undefined>(undefined);
  protected pendingImageUrl = signal('');
  protected pendingDocs = signal<PendingDoc[]>([]);
  protected newDocType = signal('Spec sheet');
  protected dropOver = signal<'image' | 'docs' | null>(null);
  protected dialog = signal<DialogState | null>(null);
  protected releaseOpen = signal(false);
  protected releaseTo = signal('');
  protected nextNumber = computed(() => { this.tick(); const d = this.draft(); return this.isNew() && d ? this.svc.nextNumber(d.itemCategoryCode) : ''; });

  private originalObj = computed(() => (this.original() && !this.isNew() ? (JSON.parse(this.original()) as ReleasedProduct) : null));
  protected dirty = computed(() => {
    this.tick();
    const d = this.draft();
    return !!d && this.editing() && (JSON.stringify(d) !== this.original() || this.pendingImage() !== undefined || this.pendingDocs().length > 0);
  });
  protected allOpen = computed(() => this.visibleSections().every((s) => this.open().has(s.id)));
  protected crumbs = computed(() => {
    const d = this.draft();
    return [
      ...pageTrail(MODULE_MAP.get(MOD)!, findPage(MOD, PAGE), this.isNew() || !!this.recordId()),
      ...(this.isNew() ? [{ label: 'New' }] : this.recordId() && d ? [{ label: `${d.productCode} · ${d.company}` }] : []),
    ];
  });

  /* ---------------- rules ---------------- */
  protected problems = computed(() => {
    this.tick();
    const d = this.draft();
    if (!d) return { errors: {} as Record<string, string>, warnings: {} as Record<string, string> };
    const others = this.refs().filter((r) => r.productId !== d.productId);
    const p = productProblems(d, { today: TODAY, others, role: this.role(), original: this.originalObj() });
    return { errors: { ...this.serverErrors(), ...p.errors }, warnings: p.warnings };
  });
  protected complete = computed(() => { this.tick(); const d = this.draft(); return d ? completeness(d) : { pct: 0, filled: 0, total: 0, missing: [] }; });
  protected err = (k: string) => (this.submitted() || !this.editing() ? this.problems().errors[k] ?? '' : '');
  protected warn = (k: string) => this.problems().warnings[k] ?? '';
  protected sectionErrors = computed(() => {
    const out = new Map<SectionId, number>();
    if (!this.submitted()) return out;
    for (const k of Object.keys(this.problems().errors)) { const s = sectionOfKey(k); out.set(s, (out.get(s) ?? 0) + 1); }
    return out;
  });
  protected missingBySection = computed(() => {
    const m = new Map<SectionId, number>();
    for (const x of this.complete().missing) m.set(x.section, (m.get(x.section) ?? 0) + 1);
    return m;
  });
  protected visibleSections = computed(() => { this.tick(); const d = this.draft(); return SECTIONS.filter((s) => !d || sectionShown(s.id, d)); });
  protected hiddenSections = computed(() => { this.tick(); const d = this.draft(); return d ? SECTIONS.filter((s) => !sectionShown(s.id, d)) : []; });
  protected transitions = computed(() => { this.tick(); const d = this.draft(); return d && !this.isNew() ? transitionsFor(d) : []; });
  protected allowedTx = computed(() => { const d = this.draft(); return d ? ALLOWED_TRANSACTIONS[d.lifecycleStatus] : ''; });
  protected releaseTargets = computed(() => { const d = this.draft(); return d ? COMPANIES.filter((c) => !d.releasedTo.includes(c.code) && sitesOf(c.code).length) : []; });
  protected warnings = computed(() => Object.entries(this.problems().warnings));

  /** Section → fieldset name → fields that show. */
  protected layout = computed(() => {
    this.tick();
    const d = this.draft();
    const out = new Map<SectionId, { name: string; fields: FieldDef[]; company: boolean }[]>();
    if (!d) return out;
    for (const s of SECTIONS) {
      const groups: { name: string; fields: FieldDef[]; company: boolean }[] = [];
      for (const f of FIELDS.filter((x) => x.section === s.id && x.kind !== 'hidden' && shown(x.key, d))) {
        if (f.kind === 'image') continue;
        let g = groups.find((x) => x.name === f.group);
        // Each fieldset holds either base details (global) or one company's values.
        if (!g) groups.push((g = { name: f.group, fields: [], company: f.level === 'Company' }));
        g.fields.push(f);
      }
      out.set(s.id, groups);
    }
    return out;
  });
  protected gridsFor = (s: SectionId) => { this.tick(); const d = this.draft(); return d ? GRIDS.filter((g) => g.section === s && gridShown(g.key, d)) : []; };

  constructor() {
    if (!this.company()) this.company.set(this.defaultCompany);
    // Track the command bar's height (it changes with the ribbon and between list and product).
    const destroy = inject(DestroyRef);
    trackHeight(() => this.paneEl()?.nativeElement as HTMLElement | undefined, (h) => this.apH.set(h), (fn) => destroy.onDestroy(fn));
    // Watch scrolling: past 120px unpinned options hide (they come back near the top).
    afterNextRender(() => {
      const c = document.getElementById('canvas');
      if (!c) return;
      let raf = 0;
      const onScroll = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          // The list's table can scroll inside itself, so count that too.
          const y = c.scrollTop + (this.listMode() ? (c.querySelector('.rp-grid-card .grid-scroll')?.scrollTop ?? 0) : 0);
          if (y > 120 && !this.scrolled()) this.scrolled.set(true);
          else if (y < 8 && this.scrolled()) this.scrolled.set(false);
          this.scrollTick.update((n) => n + 1);
        });
      };
      // Scroll events don't bubble: listen in the capture phase to hear the page and the table.
      c.addEventListener('scroll', onScroll, { passive: true, capture: true });
      destroy.onDestroy(() => { c.removeEventListener('scroll', onScroll, { capture: true }); cancelAnimationFrame(raf); });
    });
    // Switching company in the header switches the list too.
    effect(() => {
      const co = this.session.companyCode();
      untracked(() => {
        if (co === this.company()) return;
        if (this.dirty()) { this.session.setCompany(this.company()); this.toast.show('Save or discard your changes before switching company.', 'info'); return; }
        this.setCompany(co);
      });
    });
    // Opening another company's record (e.g. from the Released to chips) makes it the working company.
    effect(() => { const co = this.company(); if (co) untracked(() => this.session.setCompany(co)); });
    // The details view has no page header, so the breadcrumb is set here.
    const trail = inject(BreadcrumbService);
    effect(() => trail.set(this.crumbs()));
    // The company follows the record being opened.
    effect(() => {
      const p = this.parsed();
      if (p && COMPANIES.some((c) => c.code === p.company) && p.company !== untracked(this.company)) this.company.set(p.company);
    });
    effect(() => {
      const co = this.company();
      untracked(() => this.loadList(co));
    });
    effect(() => {
      const code = this.selectedCode();
      const rows = this.rows();
      const co = this.company();
      if (!code || !rows.length || this.isNew()) return;
      untracked(() => this.select(co, code));
    });
    this.svc.refs().then((r) => this.refs.set(r), () => undefined);
  }

  private loadList(company: string) {
    this.loading.set(true);
    this.svc.list(company).then((r) => { if (this.company() === company) { this.rows.set(r); this.loading.set(false); } }, (e) => { this.loading.set(false); this.toast.show(e.message, 'danger'); });
  }

  private async select(company: string, code: string) {
    const d = await this.svc.load(company, code).catch((e) => { this.toast.show(e.message, 'danger'); return null; });
    if (this.selectedCode() !== code || this.company() !== company) return;
    this.setRecord(d);
    if (d) {
      this.titleSvc.setTitle(`${d.productName} | SIS Infinity`);
      const dest = destinationFor(['m', MOD, PAGE, `${company}-${code}`], d.productName);
      if (dest) this.wb.visit(dest);
    }
  }

  private setRecord(d: ReleasedProduct | null) {
    if (d) normalize(d);
    this.draft.set(d);
    this.original.set(d ? JSON.stringify(d) : '');
    this.editing.set(false); this.isNew.set(false); this.submitted.set(false); this.pending.set(null); this.serverErrors.set({});
    this.pendingImage.set(undefined); this.pendingImageUrl.set(''); this.pendingDocs.set([]);
    this.imageUrl.set('');
    if (d?.imageRef) this.svc.imageUrl(d.productCode, d.imageRef).then((u) => { if (this.draft()?.productCode === d.productCode) this.imageUrl.set(u); }, () => undefined);
    this.tick.update((t) => t + 1);
  }

  /* ---------------- context changes ---------------- */
  setCompany(code: string) {
    if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
    this.company.set(code);
    this.session.setCompany(code);
    this.grid()?.clearSelection();
    this.isNew.set(false);
    this.router.navigate(['/m', MOD, PAGE]);
  }

  /* ---------------- list ---------------- */
  choose(code: string) {
    const id = `${this.company()}-${code}`;
    if (this.dirty()) { this.pending.set(id); return; }
    if (this.isNew()) this.isNew.set(false);
    this.router.navigate(['/m', MOD, PAGE, id]);
  }
  /** Opens a product from the list. */
  openRow(r: Row) { this.choose(String(r['code'])); }
  /** Previous or next product in the list. */
  step(delta: number) {
    const { i, n } = this.position();
    const next = this.rows()[i + delta];
    if (i >= 0 && next && i + delta < n) this.choose(next.code);
  }
  /** The same product as released to another company. */
  openCompany(code: string) {
    const d = this.draft();
    if (!d || code === d.company) return;
    if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
    this.company.set(code);
    this.router.navigate(['/m', MOD, PAGE, `${code}-${d.productCode}`]);
  }
  /* ---------------- action pane ---------------- */
  /** Tabs, with the workflow steps that apply right now under General > Lifecycle. */
  protected paneTabs = computed<PaneTab[]>(() => {
    const steps: PaneAction[] = this.transitions().map((t) => ({ label: t.label, icon: t.icon, run: `wf:${t.action}`, on: R, changes: true, needsRecord: true, danger: t.danger }));
    const d = this.draft();
    if (d?.scheduledStatus) steps.push({ label: 'Cancel scheduled change', icon: 'x', run: 'cancel-schedule', on: R, changes: true, needsRecord: true });
    const pin: PaneAction = { label: this.pinned() ? 'Unpin options' : 'Pin options', icon: 'pin', run: 'pin' };
    return PANE_TABS.map((t) => t.name === 'General' ? { ...t, groups: t.groups.map((g) => g.name === 'Lifecycle' ? { ...g, actions: steps } : g) }
      : t.name === 'Options' ? { ...t, groups: t.groups.map((g) => g.name === 'Page' ? { ...g, actions: [...g.actions, pin] } : g) } : t);
  });
  /** Always-visible commands. */
  protected paneQuick = computed<PaneAction[]>(() => {
    if (this.listMode()) {
      const n = this.selection().length;
      return [
        { label: 'New product', icon: 'plus', run: 'new', changes: true, primary: true },
        { label: 'Open', icon: 'file', run: 'open-selected', needsRecord: true, single: true },
        { label: n > 1 ? `Delete ${n} drafts` : 'Delete draft', icon: 'trash', run: 'delete-selected', needsRecord: true, changes: true, danger: true },
        { label: 'Refresh', icon: 'refresh', run: 'refresh' },
      ];
    }
    const d = this.draft();
    if (this.editing()) return [
      { label: this.saving() ? 'Saving…' : this.isNew() ? 'Create' : 'Save', icon: 'save', run: 'save', primary: true, changes: true },
      { label: 'Discard', icon: 'x', run: 'discard', changes: true },
    ];
    const out: PaneAction[] = [
      { label: 'New', icon: 'plus', run: 'new', changes: true },
      { label: 'Edit', icon: 'edit', run: 'edit', changes: true, needsRecord: true },
    ];
    if (d?.lifecycleStatus === 'Draft' && !d.firstTransactionAt) out.push({ label: 'Delete', icon: 'trash', run: 'delete', changes: true, needsRecord: true, danger: true });
    const next = this.transitions().find((t) => t.primary);
    if (next) out.push({ label: next.label, icon: next.icon, run: `wf:${next.action}`, changes: true, needsRecord: true, primary: true });
    return out;
  });
  protected paneContext = computed<PaneContext>(() => ({
    mode: this.listMode() ? 'list' : 'record', records: this.listMode() ? this.selection().length : this.draft() && !this.isNew() ? 1 : 0, canChange: this.canChange(), busy: this.saving() || this.bulkBusy(),
  }));

  /** Runs a command from the action pane. */
  act(a: PaneAction) {
    const d = this.draft();
    if (a.go) {
      const [path, filter] = a.go.split('|');
      const [mod, page] = path.split('/');
      const q = d && !this.listMode() ? (filter === 'product' ? d.productName : filter === 'vendor' ? lookup(d.primaryVendorId)?.name ?? '' : '') : '';
      if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
      this.router.navigate(['/m', mod, page], q ? { queryParams: { q } } : {});
      return;
    }
    const run = a.run ?? '';
    if (run.startsWith('section:')) { this.goTo(run.slice(8) as SectionId); return; }
    if (run.startsWith('grid:')) { const [, sec, key] = run.split(':'); this.goTo(sec as SectionId, key); return; }
    if (run.startsWith('wf:')) { this.openTransition(run.slice(3) as Action); return; }
    switch (run) {
      case 'new': this.create(); break;
      case 'edit': this.edit(); break;
      case 'save': this.save(); break;
      case 'discard': this.discard(); break;
      case 'delete': this.remove(); break;
      case 'open-selected': {
        const sel = this.selection();
        if (sel.length !== 1) { this.toast.show('Select one product to open.', 'info'); break; }
        const row = this.listRows().find((r) => r._id === sel[0]);
        if (row) this.openRow(row);
        break;
      }
      case 'delete-selected': this.removeSelected(); break;
      case 'refresh': this.refresh(); if (d && !this.isNew() && !this.editing()) this.select(this.company(), d.productCode); break;
      case 'release':
        if (!this.releaseTargets().length) { this.toast.show('This product is already released to every company.', 'info'); break; }
        this.releaseTo.set(this.releaseTargets()[0].code); this.releaseOpen.set(true); break;
      case 'cancel-schedule': this.cancelSchedule(); break;
      case 'pin': this.togglePin(); break;
      case 'missing':
        if (this.complete().missing.length) this.goToMissing(); else this.toast.show('All mandatory fields are filled in.', 'success');
        break;
      case 'expand': this.open.set(new Set(this.visibleSections().map((x) => x.id))); break;
      case 'collapse': this.open.set(new Set()); break;
      case 'copy-link':
        navigator.clipboard?.writeText(location.href).then(() => this.toast.show('Link copied.'), () => this.toast.show(location.href, 'info'));
        break;
      case 'print':
        this.open.set(new Set(this.visibleSections().map((x) => x.id)));
        setTimeout(() => window.print(), 150);
        break;
    }
  }

  /** Back to the product list. */
  backToList() {
    if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
    this.isNew.set(false);
    this.setRecord(null);
    this.router.navigate(['/m', MOD, PAGE]);
  }
  refresh() { this.loadList(this.company()); this.svc.refs().then((r) => this.refs.set(r), () => undefined); }

  /* ---------------- actions ---------------- */
  edit() {
    const d = this.draft();
    if (!this.canChange() || !d) return;
    // Changes to a product past Draft need a fresh reason.
    if (d.lifecycleStatus !== 'Draft') { d.changeReason = ''; this.changed(); }
    this.editing.set(true);
  }

  create() {
    if (!this.canChange()) return;
    if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
    const d = this.svc.blank(this.company());
    normalize(d);
    this.setRecord(d);
    this.original.set(JSON.stringify(d));
    this.isNew.set(true); this.editing.set(true);
    this.open.set(new Set(['general']));
    setTimeout(() => document.querySelector<HTMLInputElement>('.rp-detail input:not([type=checkbox])')?.focus());
  }

  discard() {
    const p = this.pending();
    if (this.isNew()) { this.isNew.set(false); this.setRecord(null); if (this.selectedCode()) this.select(this.company(), this.selectedCode()); }
    else { this.setRecord(JSON.parse(this.original()) as ReleasedProduct); }
    this.pending.set(null);
    if (p) this.router.navigate(['/m', MOD, PAGE, p]);
  }

  async save() {
    const d = this.draft();
    if (!d || this.saving()) return;
    this.submitted.set(true);
    const errs = Object.keys(this.problems().errors);
    if (errs.length) { this.revealErrors(); return; }
    this.saving.set(true);
    const wasNew = this.isNew();
    try {
      let saved = wasNew ? await this.svc.create(d) : await this.svc.save(d);
      // Files go up once the product exists.
      const img = this.pendingImage();
      if (img !== undefined) await this.svc.setImage(saved, img);
      for (const p of this.pendingDocs()) await this.svc.uploadDoc(saved, p.file, p.docType);
      if (img !== undefined || this.pendingDocs().length) saved = (await this.svc.load(saved.company, saved.productCode)) ?? saved;
      this.saving.set(false);
      this.setRecord(saved);
      this.toast.show(wasNew ? `Created ${saved.productCode} as a draft. Complete the mandatory fields, then submit it for review.` : `Saved ${saved.productCode}.`);
      this.loadList(this.company());
      this.svc.refs().then((r) => this.refs.set(r), () => undefined);
      const p = this.pending(); this.pending.set(null);
      if (p) this.router.navigate(['/m', MOD, PAGE, p]);
      else if (wasNew) this.router.navigate(['/m', MOD, PAGE, `${saved.company}-${saved.productCode}`]);
    } catch (e) {
      this.saving.set(false);
      const fields = (e as ProductError).fields ?? (e as { fields?: Record<string, string> }).fields ?? {};
      this.serverErrors.set(fields);
      this.toast.show((e as Error).message, 'danger');
      if (Object.keys(fields).length) this.revealErrors();
    }
  }

  private revealErrors() {
    const keys = Object.keys(this.problems().errors);
    this.open.update((s) => { const n = new Set(s); keys.forEach((k) => n.add(sectionOfKey(k))); return n; });
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>('.rp-detail .field.invalid input, .rp-detail .field.invalid select, .rp-detail .field.invalid textarea, .rp-detail tr.invalid input, .rp-detail tr.invalid select, .rp-detail .invalid-block');
      el?.focus(); el?.scrollIntoView({ block: 'center' });
    });
    const n = keys.length;
    this.toast.show(n === 1 ? Object.values(this.problems().errors)[0] : `Fix ${n} highlighted fields before saving.`, 'danger');
  }

  /* ---------------- multi-select on the list ---------------- */
  /** Product numbers ticked in the list (checkboxes on the left). */
  protected selection = signal<string[]>([]);
  protected bulkBusy = signal(false);
  private grid = viewChild(DataGridComponent);
  /** Deletes the ticked products that are drafts without stock transactions; the rest are skipped and named. */
  async removeSelected() {
    const codes = this.selection();
    if (!codes.length || !this.canChange()) return;
    this.bulkBusy.set(true);
    const co = this.company();
    const deleted: string[] = []; const skipped: string[] = [];
    for (const code of codes) {
      try {
        const d = await this.svc.load(co, code);
        if (!d || d.lifecycleStatus !== 'Draft' || d.firstTransactionAt) { skipped.push(code); continue; }
        await this.svc.remove(d);
        deleted.push(code);
      } catch { skipped.push(code); }
    }
    this.bulkBusy.set(false);
    this.grid()?.clearSelection();
    this.refresh();
    if (deleted.length && !skipped.length) this.toast.show(`Deleted ${deleted.length} draft${deleted.length > 1 ? 's' : ''} from ${co}.`);
    else if (deleted.length) this.toast.show(`Deleted ${deleted.length}; kept ${skipped.length} that aren't drafts or have stock transactions (${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}).`, 'info');
    else this.toast.show(`Nothing deleted. Only drafts without stock transactions can be deleted.`, 'info');
  }

  async remove() {
    const d = this.draft();
    if (!d || this.isNew() || !this.canChange()) return;
    try {
      await this.svc.remove(d);
      this.toast.show(`Deleted ${d.productCode} from ${d.company}.`);
      this.setRecord(null);
      this.loadList(this.company());
      this.router.navigate(['/m', MOD, PAGE]);
    } catch (e) { this.toast.show((e as Error).message, 'danger'); }
  }

  /* ---------------- workflow ---------------- */
  openTransition(action: Action) {
    const t = TRANSITIONS.find((x) => x.action === action)!;
    const d = this.draft()!;
    if (action === 'submit' && this.complete().pct < 100) {
      this.toast.show(`Complete the mandatory fields first: ${this.complete().missing.length} missing.`, 'danger');
      this.goToMissing();
      return;
    }
    this.dialog.set({ action, label: t.label, reason: '', effectiveDate: '', replacedById: d.replacedById, needsReason: t.reason, busy: false, error: '' });
    setTimeout(() => document.querySelector<HTMLElement>('.rp-dialog textarea, .rp-dialog input')?.focus());
  }
  async confirmTransition() {
    const s = this.dialog();
    const d = this.draft();
    if (!s || !d) return;
    if (s.needsReason && !s.reason.trim()) { this.dialog.set({ ...s, error: 'Give a reason for this change.' }); return; }
    this.dialog.set({ ...s, busy: true, error: '' });
    try {
      const out = await this.svc.transition(d, {
        action: s.action, reason: s.reason, effectiveDate: s.effectiveDate,
        ...(['phaseOut', 'obsolete'].includes(s.action) ? { replacedById: s.replacedById } : {}),
      });
      this.dialog.set(null);
      this.setRecord(out);
      this.loadList(this.company());
      this.toast.show(out.scheduledStatus ? `${out.productCode} will change to ${out.scheduledStatus} on ${fmtDate(out.scheduledOn)}.` : `${out.productCode} is now ${out.lifecycleStatus}.`);
    } catch (e) {
      this.dialog.set({ ...s, busy: false, error: (e as Error).message });
    }
  }
  async cancelSchedule() {
    const d = this.draft();
    if (!d) return;
    try { this.setRecord(await this.svc.cancelSchedule(d)); this.loadList(this.company()); this.toast.show('Cancelled the scheduled status change.'); }
    catch (e) { this.toast.show((e as Error).message, 'danger'); }
  }
  setDialog(patch: Partial<DialogState>) { const s = this.dialog(); if (s) this.dialog.set({ ...s, ...patch, error: '' }); }

  async release() {
    const d = this.draft();
    const to = this.releaseTo();
    if (!d || !to) return;
    try {
      const out = await this.svc.release(d, to);
      this.releaseOpen.set(false);
      this.toast.show(`Released ${out.productCode} to ${to}. Price, tax, stock and purchasing start from ${to}'s defaults.`, 'success', {
        label: 'Open', run: () => { this.company.set(to); this.router.navigate(['/m', MOD, PAGE, `${to}-${out.productCode}`]); },
      });
      const cur = await this.svc.load(d.company, d.productCode);
      if (cur) this.setRecord(cur);
    } catch (e) { this.toast.show((e as Error).message, 'danger'); }
  }

  /* ---------------- fields ---------------- */
  v = (f: FieldDef) => { this.tick(); const d = this.draft(); return d ? getVal(d, f.key) : null; };
  req = (f: FieldDef) => { this.tick(); const d = this.draft(); return !!d && required(f.key, d); };
  lock = (f: FieldDef) => { this.tick(); const d = this.draft(); return d && this.editing() ? (this.isNew() && f.key === 'itemCategoryCode' ? '' : lockReason(f.key, d, this.role())) : ''; };

  set(f: FieldDef, value: unknown) {
    const d = this.draft();
    if (!d) return;
    const before = getVal(d, f.key);
    setVal(d, f.key, value);
    switch (f.key) {
      case 'itemCategoryCode': case 'productType':
        if (this.isNew() || d.productId == null) applyCategoryDefaults(d);
        if (f.key === 'itemCategoryCode' && ITEM_CATEGORY_MAP.get(String(value))?.service) d.productType = 'Service';
        break;
      case 'productName':
        if (!d.searchName || d.searchName === String(before ?? '').slice(0, 40)) d.searchName = String(value).trim().slice(0, 40);
        break;
      case 'baseUom':
        if (d.purchaseUom === before) d.purchaseUom = String(value);
        if (d.salesUom === before) d.salesUom = String(value);
        break;
      case 'volume': d.volumeOverride = value != null; break;
      case 'defaultWhId': {
        if (d.defaultLocId != null && Number(lookup(d.defaultLocId)?.attrs?.['warehouse']) !== d.defaultWhId) d.defaultLocId = null;
        break;
      }
      case 'isHazardous': if (!value) d.unNumber = ''; break;
      case 'isCatchWeight': if (!value) d.secondaryUom = ''; break;
      case 'isBatchTracked': if (!value) d.batchSeqId = null; break;
      case 'isVariantMaster': if (!value) { d.dimValues = []; d.variantDimGroupId = null; } break;
    }
    this.changed();
  }
  autoVolume() { const d = this.draft(); if (d) { d.volumeOverride = false; this.changed(); } }

  unitFor(f: FieldDef): string {
    const d = this.draft();
    if (!d) return '';
    const co = companyFacts(d.company).currency;
    switch (f.key) {
      case 'stdPurchPrice': return d.purchCurrency || co;
      case 'baseSalesPrice': return d.salesCurrency || co;
      case 'standardCost': case 'avgCost': case 'lastPurchCost': return co;
      case 'netWeight': case 'grossWeight': return d.weightUom;
      case 'length': case 'width': case 'height': return d.dimensionUom;
      case 'volume': return d.volumeUom;
      case 'purchMoq': case 'purchMultiple': return d.purchaseUom;
      case 'salesMoq': case 'salesMultiple': return d.salesUom;
      case 'safetyStock': case 'reorderPoint': case 'maxQty': case 'fixedOrderQty': case 'costingLotSize': return d.baseUom;
      case 'warrantyMonths': return 'months';
    }
    if (f.unit) return f.unit;
    if (/Days$/.test(f.key)) return 'days';
    if (f.kind === 'percent') return '%';
    return '';
  }

  private allOptions = computed(() => {
    this.tick();
    const d = this.draft();
    const out = new Map<string, Opt[]>();
    if (!d) return out;
    const fact = companyFacts(d.company);
    for (const f of FIELDS) {
      if (f.options && f.kind !== 'chips') { out.set(f.key, f.options.map((o) => ({ value: o, label: o }))); continue; }
      const l = f.list;
      if (!l) continue;
      let o: Opt[] = [];
      switch (l) {
        case 'uom': o = UOMS.filter((u) => !f.uomClass || u.cls === f.uomClass).map((u) => ({ value: u.code, label: `${u.code} · ${u.name}` })); break;
        case 'itemCategory': o = ITEM_CATEGORIES.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` })); break;
        case 'company': o = COMPANIES.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` })); break;
        case 'country': o = COUNTRIES.map(([c, n]) => ({ value: c, label: `${c} · ${n}` })); break;
        case 'currency': o = CURRENCIES.map((c) => ({ value: c, label: c })); break;
        case 'product': o = this.refs().filter((r) => r.productId !== d.productId).map((r) => ({ value: r.productId!, label: `${r.productCode} · ${r.productName}` })); break;
        case 'hs': o = HS_CODES.map((h) => ({ value: h.code, label: `${h.code} · ${h.name}` })); break;
        case 'dg': o = DG_CODES.map((h) => ({ value: h.code, label: `${h.code} · ${h.name}` })); break;
        case 'category': case 'procCategory': case 'salesCategory': o = leaves(l).map((x) => ({ value: x.id, label: x.name, group: x.group })); break;
        case 'warehouse': {
          // Warehouses of every site of the company.
          const sites = sitesOf(d.company).map((x) => x.id);
          o = WAREHOUSES.filter((w) => sites.includes(Number(w.attrs?.['site']))).map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }));
          break;
        }
        case 'location': {
          const wh = d.defaultWhId;
          o = LOCATIONS.filter((x) => wh != null && x.attrs?.['warehouse'] === wh).map((x) => ({ value: x.id, label: x.code }));
          break;
        }
        case 'site': o = sitesOf(d.company).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })); break;
        case 'taxGroup': o = TAX_GROUPS.map((t) => ({ value: t.id, label: t.attrs?.['kind'] === 'standard' ? `${t.name} ${fact.vatRate}%` : t.attrs?.['kind'] === 'zero' ? `${t.name} 0%` : t.name })); break;
        case 'bom': o = BOMS.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}${b.attrs?.['status'] !== 'Approved' ? ` (${String(b.attrs?.['status']).toLowerCase()})` : ''}` })); break;
        case 'vendor':
          // The primary vendor comes from the Approved Vendor List.
          o = VENDORS.filter((v) => f.key !== 'primaryVendorId' || d.vendors.some((x) => x.vendorId === v.id) || v.id === d.primaryVendorId).map((v) => ({ value: v.id, label: `${v.code} · ${v.name}` }));
          break;
        case 'attributeSet': o = ATTRIBUTE_SETS.map((a) => ({ value: a.id, label: a.name })); break;
        default: o = LISTS[l as ListName].map((x) => ({ value: x.id, label: ['storageDimGroup', 'variantDimGroup', 'atpRule', 'postingGroup', 'taxGroup', 'numberSeq'].includes(l) ? x.name : `${x.code} · ${x.name}` }));
      }
      out.set(f.key, o);
    }
    return out;
  });
  opts = (f: FieldDef) => this.allOptions().get(f.key) ?? [];

  /* ---------------- sections ---------------- */
  isOpen(id: SectionId) { return this.open().has(id); }
  toggle(id: SectionId) { const n = new Set(this.open()); n.has(id) ? n.delete(id) : n.add(id); this.open.set(n); }
  /* ---------------- pinned header and header items ---------------- */
  /**
   * Two pins per view, remembered per user:
   *  - header: the command bar stays on top while scrolling;
   *  - items: in the list, the filter bar and column titles stay in view (the table scrolls inside itself);
   *    in a product, the summary (name, status, key values, completeness) stays under the command bar.
   */
  private pinSvc = inject(PinService);
  private pinState = this.pinSvc.for('rp', () => this.listMode());
  protected pinned = this.pinState.header;
  /** The tabs are always frozen; this pins the options under the open tab (on by default). */
  /** The Pin menu in the command bar (the tabs themselves are always frozen). */
  togglePin() { this.pinSvc.toggleRibbon('rp', this.listMode()); }
  /** Page scroll, so unpinned options can hide while scrolling. */
  protected scrolled = signal(false);
  protected scrollTick = signal(0);
  /** Height of the command bar, so pinned product details sit right under a pinned header. */
  protected apH = signal(0);
  private paneEl = viewChild(ActionPaneComponent, { read: ElementRef });

  toggleAll() { this.open.set(this.allOpen() ? new Set() : new Set(this.visibleSections().map((s) => s.id))); }
  goTo(id: SectionId, key?: string) {
    this.open.update((s) => new Set(s).add(id));
    setTimeout(() => {
      const target = key ? document.querySelector<HTMLElement>(`[data-key="${key}"]`) : null;
      (target ?? document.getElementById(`rps-${id}`))?.scrollIntoView({ behavior: 'smooth', block: key ? 'center' : 'start' });
      target?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    });
  }
  goToMissing() {
    const m = this.complete().missing[0];
    if (!m) return;
    if (!this.editing() && this.canChange()) this.edit();
    this.goTo(m.section, m.key.split('.')[0]);
  }
  goToMissingItem(m: { key: string; section: SectionId }) {
    this.goTo(m.section, m.key.split('.')[0]);
  }

  /** Key values shown in the summary card. */
  facts(): [string, string][] {
    this.tick();
    const d = this.draft();
    if (!d) return [];
    const money = (ccy: string, n: number | null | undefined) => n == null ? '—' : `${ccy} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const name = (id: number | null | undefined) => { const l = lookup(id); return l ? l.name : '—'; };
    return [
      ['Base unit', d.baseUom || '—'],
      ['Sales price', d.isSellable ? money(d.salesCurrency, d.baseSalesPrice) : 'Not sellable'],
      ['Purchase price', d.isPurchasable ? money(d.purchCurrency, d.stdPurchPrice) : 'Not purchasable'],
      ['Average cost', money(d.salesCurrency || d.purchCurrency, d.avgCost ?? d.standardCost)],
      ['Primary vendor', d.isPurchasable ? name(d.primaryVendorId) : 'Not purchasable'],
      ['Lead time', d.purchLeadDays != null ? `${d.purchLeadDays} days` : '—'],
      ['Default warehouse', d.isStocked ? name(d.defaultWhId) : 'Not stocked'],
      ['Safety stock', d.isStocked && d.safetyStock != null ? `${d.safetyStock} ${d.baseUom}` : '—'],
      ['Owning company', d.ownerCompanyId || '—'],
    ];
  }

  summary(id: SectionId): string[] {
    this.tick();
    const d = this.draft();
    if (!d) return [];
    const s = d;
    const cat = ITEM_CATEGORY_MAP.get(d.itemCategoryCode)?.name;
    const vendor = lookup(d.primaryVendorId)?.name;
    switch (id) {
      case 'general': return [cat ?? 'No category', d.productType, lookup(d.brandId)?.name ?? ''].filter(Boolean);
      case 'classification': return [lookup(d.categoryId)?.name ?? 'No category', d.hsCode ? `HS ${d.hsCode}` : '', d.isHazardous ? `Hazardous ${d.unNumber}` : ''].filter(Boolean);
      case 'units': return [`Base ${d.baseUom}`, d.netWeight != null ? `${d.netWeight} ${d.weightUom}` : '', d.length != null ? `${d.length}×${d.width}×${d.height} ${d.dimensionUom}` : ''].filter(Boolean);
      case 'variants': return d.isVariantMaster ? [lookup(d.variantDimGroupId)?.name ?? 'No dimension group', `${d.variants.length} variants`] : ['Not a product master'];
      case 'inventory': return d.isStocked ? [lookup(d.storageDimGroupId)?.name ?? '', d.isBatchTracked ? 'Batch tracked' : '', d.serialControl !== 'None' ? `Serial ${d.serialControl.toLowerCase()}` : '', s?.pickingStrategy ?? ''].filter(Boolean) : ['Not stocked'];
      case 'procurement': return d.isPurchasable ? [vendor ?? 'No primary vendor', `${d.vendors.length} approved vendor${d.vendors.length === 1 ? '' : 's'}`] : ['Not purchasable'];
      case 'sales': return d.isSellable ? [d.baseSalesPrice != null ? `${d.salesCurrency} ${d.baseSalesPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : 'No price', d.salesChannels.join(', ')].filter(Boolean) : ['Not sellable'];
      case 'manufacturing': return s ? [s.supplyType, s.supplyType === 'Make' || s.supplyType === 'Both' ? lookup(s.defaultBomId)?.code ?? 'No BOM' : '', `Rev ${d.revision || '—'}`].filter(Boolean) : [];
      case 'costing': return [d.valuationMethod, s?.planningMethod ?? ''].filter(Boolean);
      case 'lifecycle': return [d.lifecycleStatus, `Version ${d.versionNo}`, `${d.completenessPct}% complete`];
    }
  }

  /* ---------------- grids ---------------- */
  gridRows(g: GridDef): Record<string, unknown>[] { this.tick(); const d = this.draft(); return d ? ((d as unknown as Record<string, unknown>)[g.key] as Record<string, unknown>[]) ?? [] : []; }
  cell(row: Record<string, unknown>, key: string, value: unknown) { row[key] = value; this.changed(); }
  num(raw: string): number | null { if (raw === '' || raw == null) return null; const n = Number(raw); return Number.isFinite(n) ? n : null; }
  addRow(g: GridDef) {
    const d = this.draft();
    if (!d) return;
    const id = `${g.key}-${Date.now().toString(36)}`;
    const co = companyFacts(d.company).currency;
    switch (g.key) {
      case 'certs': d.certs.push({ id, certType: 'Halal', certNo: '', issuer: '', validFrom: '', expiry: '', docId: '' }); break;
      case 'uomConv': d.uomConv.push({ id, fromUom: d.purchaseUom !== d.baseUom ? d.purchaseUom : 'BOX', toUom: d.baseUom, factor: null }); break;
      case 'packLevels': {
        const next = PACK_LEVELS.find((l) => !d.packLevels.some((p) => p.level === l)) ?? 'Case';
        d.packLevels.push({ id, level: next, uom: next === 'Each' ? d.baseUom : next === 'Pallet' ? 'PAL' : 'CTN', qty: next === 'Each' ? 1 : null, gtin: '', length: null, width: null, height: null });
        break;
      }
      case 'vendors': d.vendors.push({ id, vendorId: null, vendorItem: '', leadTime: null, moq: null, price: null, ccy: co, validFrom: '', validTo: '', priority: d.vendors.length + 1 }); break;
    }
    this.changed();
  }
  removeRow(g: GridDef, i: number) {
    const d = this.draft();
    if (!d) return;
    const list = (d as unknown as Record<string, unknown[]>)[g.key];
    const [row] = list.splice(i, 1) as { id?: string; vendorId?: number }[];
    if (g.key === 'vendors' && row?.vendorId === d.primaryVendorId) d.primaryVendorId = null;
    if (g.key === 'docs' && row?.id) for (const c of d.certs) if (c.docId === row.id) c.docId = '';
    this.changed();
  }
  gtinOk = (v: unknown) => !v || gtinValid(String(v));
  uomsFor = () => UOMS;
  lookupName = (id: unknown) => lookup(Number(id))?.name ?? '';

  /* Dynamic attributes */
  attributes = computed(() => { this.tick(); const d = this.draft(); return d ? templateOf(d) : []; });
  templateName = computed(() => { this.tick(); return lookup(this.draft()?.attributeSetId)?.name ?? ''; });
  setAttr(code: string, value: string) { const d = this.draft(); if (d) { d.attributes = { ...d.attributes, [code]: value }; this.changed(); } }

  /* Variant matrix */
  dims = computed(() => { this.tick(); return dimsOfGroup(this.draft()?.variantDimGroupId ?? null); });
  dimValues = (dim: VariantDimension) => DIMENSION_VALUES[dim];
  isAllowed = (dim: VariantDimension, code: string) => { this.tick(); return !!this.draft()?.dimValues.some((x) => x.dimension === dim && x.value === code && x.allowed); };
  toggleAllowed(dim: VariantDimension, code: string) {
    const d = this.draft();
    if (!d) return;
    const row = d.dimValues.find((x) => x.dimension === dim && x.value === code);
    if (row) row.allowed = !row.allowed; else d.dimValues.push({ id: `dv-${dim}-${code}`, dimension: dim, value: code, allowed: true });
    this.changed();
  }
  /** Adds a variant for every allowed combination that doesn't exist yet. Existing variants keep their numbers. */
  generateVariants() {
    const d = this.draft();
    if (!d) return;
    const dims = this.dims();
    if (!dims.length) { this.toast.show('Choose a variant dimension group first.', 'info'); return; }
    let combos: Partial<Record<VariantDimension, string>>[] = [{}];
    for (const dim of dims) {
      const vals = d.dimValues.filter((x) => x.dimension === dim && x.allowed).map((x) => x.value);
      if (!vals.length) { this.toast.show(`Allow at least one ${dim} value first.`, 'info'); return; }
      combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [dim]: v })));
    }
    const order = VARIANT_DIMENSIONS.filter((x) => dims.includes(x));
    let added = 0;
    for (const c of combos) {
      const code = variantCode(d.productCode || this.nextNumber(), c, order);
      if (d.variants.some((v) => order.every((k) => v.dims[k] === c[k]))) continue;
      d.variants.push({ id: `var-${Date.now().toString(36)}-${added}`, variantCode: code, variantName: variantName(d.variantNameRule, d.productName, c), variantGtin: '', variantStatus: 'Inherit', variantPriceAdj: 0, variantWeight: null, dims: c });
      added++;
    }
    this.changed();
    this.toast.show(added ? `Added ${added} variant${added === 1 ? '' : 's'}.` : 'Every allowed combination already has a variant.', added ? 'success' : 'info');
  }
  variantDims = (v: { dims: Partial<Record<VariantDimension, string>> }) => Object.entries(v.dims).map(([k, c]) => DIMENSION_VALUES[k as VariantDimension]?.find(([x]) => x === c)?.[1] ?? c).join(' · ');

  /* ---------------- image and attachments ---------------- */
  pickImage(input: HTMLInputElement) { const f = input.files?.[0]; input.value = ''; if (f) this.takeImage(f); }
  dropImage(e: DragEvent) { e.preventDefault(); this.dropOver.set(null); const f = e.dataTransfer?.files?.[0]; if (f && this.editing()) this.takeImage(f); }
  private takeImage(file: File) {
    const bad = this.svc.checkImage(file);
    if (bad) { this.toast.show(bad, 'danger'); return; }
    this.pendingImage.set(file);
    const r = new FileReader();
    r.onload = () => this.pendingImageUrl.set(String(r.result));
    r.readAsDataURL(file);
    this.tick.update((t) => t + 1);
  }
  removeImage() { this.pendingImage.set(null); this.pendingImageUrl.set(''); this.tick.update((t) => t + 1); }
  shownImage = computed(() => { const p = this.pendingImage(); return p === null ? '' : p ? this.pendingImageUrl() : this.imageUrl(); });

  pickDocs(input: HTMLInputElement) { const files = [...(input.files ?? [])]; input.value = ''; this.takeDocs(files); }
  dropDocs(e: DragEvent) { e.preventDefault(); this.dropOver.set(null); if (this.editing()) this.takeDocs([...(e.dataTransfer?.files ?? [])]); }
  dragOver(kind: 'image' | 'docs', e: DragEvent) { if (!this.editing()) return; e.preventDefault(); this.dropOver.set(kind); }
  private takeDocs(files: File[]) {
    const ok: PendingDoc[] = [];
    for (const f of files) {
      const bad = this.svc.checkDoc(f);
      if (bad) this.toast.show(bad, 'danger');
      else ok.push({ id: `pending-${Date.now().toString(36)}-${ok.length}`, file: f, docType: f.type.startsWith('image/') ? 'Image' : this.newDocType() });
    }
    if (ok.length) { this.pendingDocs.update((l) => [...l, ...ok]); this.tick.update((t) => t + 1); }
  }
  removePending(id: string) { this.pendingDocs.update((l) => l.filter((x) => x.id !== id)); this.tick.update((t) => t + 1); }
  setPendingType(id: string, t: string) { this.pendingDocs.update((l) => l.map((x) => (x.id === id ? { ...x, docType: t } : x))); }
  download(doc: ReleasedProduct['docs'][number]) { const d = this.draft(); if (d) this.svc.downloadDoc(d, doc).catch((e) => this.toast.show(e.message, 'danger')); }
  fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  certDocs = computed(() => { this.tick(); return this.draft()?.docs ?? []; });

  changed() {
    const d = this.draft();
    if (d) normalize(d);
    if (Object.keys(this.serverErrors()).length) this.serverErrors.set({});
    this.tick.update((t) => t + 1);
    this.draft.set(d ? { ...d } : null);
  }
  fmtDate = fmtDate;
  categoryName = (c: string) => ITEM_CATEGORY_MAP.get(c)?.name ?? c;
  companyName = (c: string) => COMPANIES.find((x) => x.code === c)?.name ?? c;
  isReleased = (d: ReleasedProduct) => isReleased(d);

  onKey(e: KeyboardEvent) {
    if (this.dialog() && e.key === 'Escape') { this.dialog.set(null); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && this.editing()) { e.preventDefault(); this.save(); }
    else if (e.key === 'F2' && !this.editing() && this.draft() && this.canChange()) { e.preventDefault(); this.edit(); }
  }
}
