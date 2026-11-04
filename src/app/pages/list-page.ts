import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { BreadcrumbService, pageTrail } from '../core/breadcrumb.service';
import { DataService } from '../core/data.service';
import { PermissionsService } from '../core/permissions.service';
import { PaneAction, Row } from '../core/models';
import { releaseMessage, releaseProducts } from '../core/page-actions';
import { ReleasedProductService } from '../core/released-product.service';
import { MODULE_MAP } from '../core/registry';
import { ToastService } from '../core/toast.service';
import { WorkbenchService, destinationFor } from '../core/workbench.service';
import { ActionPaneComponent, PaneContext } from '../shared/action-pane';
import { defaultPane, copyLink } from '../core/default-pane';
import { DataGridComponent } from '../shared/data-grid';
import { IconComponent } from '../shared/icon';
import { PinService, trackHeight } from '../core/pin.service';
import { Crumb, PageHeaderComponent } from '../shared/page-header';

/** List page: one template for every entity in every module. */
@Component({
  selector: 'inf-list-page',
  imports: [RouterLink, IconComponent, PageHeaderComponent, DataGridComponent, ActionPaneComponent],
  template: `
    @if (page(); as p) {
      <div class="page page-list page-flush has-pane" [class.hdr-pinned]="pinned()" [class.hdr-free]="!pinned()" [class.items-pinned]="itemsPinned()" [class.items-free]="!itemsPinned()" [style.--ap-h.px]="pinned() ? apH() : 0">
        <inf-action-pane [label]="p.name" [tabs]="pane()" [quick]="quick" [context]="paneContext()" [findable]="false" (act)="run($event)">
          <button apEnd type="button" class="ab-btn ab-icon ab-pin-items" [class.on]="itemsPinned()" (click)="pins.toggleItems('pages', true)" [attr.aria-pressed]="itemsPinned()"
          [attr.aria-label]="itemsPinned() ? 'Unpin the filter bar and column titles' : 'Pin the filter bar and column titles'" [attr.title]="itemsPinned() ? 'Filter bar and column titles pinned. Click to unpin.' : 'Pin the filter bar and column titles'"><inf-icon name="columns" [size]="16" /></button>
          <button apEnd type="button" class="ab-btn ab-icon ab-pin" [class.on]="pinned()" (click)="pins.toggleHeader('pages', true)" [attr.aria-pressed]="pinned()"
          [attr.aria-label]="pinned() ? 'Unpin the header' : 'Pin the header'" [attr.title]="pinned() ? 'Header pinned: stays on top while you scroll. Click to unpin.' : 'Pin the header so it stays on top while you scroll'"><inf-icon name="pin" [size]="16" /></button>
        </inf-action-pane>
        <inf-page-header [crumbs]="crumbs()" [title]="p.name" [bare]="true" />
        <div class="card card-flush grid-card">
          <inf-data-grid [gridId]="moduleId() + '/' + pageId()" [columns]="p.columns" [rows]="rows()" [loading]="loading()" [noun]="p.noun"
            [initialStatus]="status() ?? ''" [initialQuery]="q() ?? ''" [advanced]="!!p.advancedGrid" [openOnClick]="true" (open)="open($event)" (selectionChange)="selection.set($event)" />
        </div>
      </div>
    } @else {
      <div class="page"><div class="empty empty-page"><h1>This page doesn't exist</h1><p>The module or page in the address can't be found.</p><a class="btn btn-primary" routerLink="/">Go to Home</a></div></div>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListPage {
  readonly moduleId = input.required<string>();
  readonly pageId = input.required<string>();
  /** Optional status pre-filter from the URL, e.g. ?status=Overdue */
  readonly status = input<string | undefined>();
  /** Optional text filter from the address (?q=), e.g. a product name when opened from Released Products. */
  readonly q = input<string | undefined>();

  private data = inject(DataService);
  private released = inject(ReleasedProductService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private titleSvc = inject(Title);
  private trail = inject(BreadcrumbService);
  private perms = inject(PermissionsService);
  protected canChange = computed(() => this.perms.canChange(this.moduleId(), this.pageId()));

  protected mod = computed(() => MODULE_MAP.get(this.moduleId()));
  protected page = computed(() => this.mod()?.pages.find((p) => p.id === this.pageId()));
  protected dest = computed(() => destinationFor(['m', this.moduleId(), this.pageId()]));
  /** The page's own action pane, or the standard one built from its module. */
  protected pane = computed(() => { const m = this.mod(); const p = this.page(); return p?.actionPane ?? (m && p ? defaultPane(m, p) : []); });
  private wb = inject(WorkbenchService);
  /** Pinned header and column titles (shared by every master and transaction list). */
  protected pins = inject(PinService);
  private pinState = this.pins.for('pages', () => true);
  protected pinned = this.pinState.header;
  protected itemsPinned = this.pinState.items;
  protected apH = signal(0);
  private paneEl = viewChild(ActionPaneComponent, { read: ElementRef });
  protected crumbs = computed<Crumb[]>(() => {
    const m = this.mod();
    return m ? pageTrail(m, this.page()) : [];
  });
  protected rows = signal<Row[]>([]);
  protected loading = signal(true);
  protected busy = signal(false);
  protected selection = signal<string[]>([]);
  private grid = viewChild(DataGridComponent);

  /** Main commands, always visible at the start of the action pane. */
  protected readonly quick: PaneAction[] = [
    { label: 'New', icon: 'plus', run: 'new', changes: true, primary: true },
    { label: 'Edit', icon: 'edit', run: 'edit', needsRecord: true },
    { label: 'Delete', icon: 'trash', run: 'delete', needsRecord: true, changes: true, danger: true },
  ];
  protected paneContext = computed<PaneContext>(() => ({ mode: 'list', records: this.selection().length, canChange: this.canChange(), busy: this.busy() || this.loading() }));

  constructor() {
    const destroy = inject(DestroyRef);
    trackHeight(() => this.paneEl()?.nativeElement as HTMLElement | undefined, (h) => this.apH.set(h), (fn) => destroy.onDestroy(fn));
    effect(() => {
      const m = this.moduleId(); const p = this.pageId();
      const page = this.page();
      if (!page) { this.trail.set([{ label: 'Home', route: ['/'] }, { label: 'Page not found' }]); return; }
      this.titleSvc.setTitle(`${page.name} | SIS Infinity`);
      this.selection.set([]);
      this.fetch(m, p);
    });
  }

  private fetch(m: string, p: string) {
    this.loading.set(true);
    this.data.load(m, p).then((rows) => {
      if (this.moduleId() !== m || this.pageId() !== p) return;
      this.rows.set(rows);
      this.loading.set(false);
    }, (e) => { this.loading.set(false); this.toast.show(e.message, 'danger'); });
  }

  reload() { this.fetch(this.moduleId(), this.pageId()); }

  /** Commands from the action pane. */
  async run(a: PaneAction) {
    if (a.go) { this.router.navigate(['/m', this.moduleId(), a.go]); return; }
    const selected = this.rows().filter((r) => this.selection().includes(r._id));
    switch (a.run) {
      case 'new': this.router.navigate(['/m', this.moduleId(), this.pageId(), 'new']); break;
      case 'edit': if (selected.length === 1) this.open(selected[0]); break;
      case 'delete': this.deleteSelected(); break;
      case 'refresh': this.reload(); break;
      case 'favorite': { const d = this.dest(); if (d) { this.wb.toggleFavorite(d); this.toast.show(this.wb.isFavorite(d.key) ? 'Added to favorites.' : 'Removed from favorites.'); } break; }
      case 'copy-link': copyLink((m) => this.toast.show(m)); break;
      case 'print': window.print(); break;
      case 'pin': this.pins.toggleHeader('pages', true); break;
      case 'pin-items': this.pins.toggleItems('pages', true); break;
      case 'export': this.grid()?.exportCsv(); break;
      case 'release': {
        if (!this.canChange() || !selected.length) return;
        this.busy.set(true);
        const res = await releaseProducts(this.data, selected, 'AE01', this.released).catch((e) => { this.toast.show(e.message, 'danger'); return null; });
        this.busy.set(false);
        if (!res) return;
        this.toast.show(releaseMessage(res), res.released ? 'success' : 'info',
          res.released ? { label: 'Open', run: () => this.router.navigate(['/m', this.moduleId(), 'released-products']) } : undefined);
        break;
      }
    }
  }

  open(r: Row) { this.router.navigate(['/m', this.moduleId(), this.pageId(), r._id]); }

  deleteSelected() {
    if (!this.canChange()) return;
    const ids = this.selection();
    const removed = this.rows().filter((r) => ids.includes(r._id));
    this.busy.set(true);
    this.data.remove(this.moduleId(), this.pageId(), ids).catch((e) => { this.busy.set(false); this.toast.show(e.message, 'danger'); return null; }).then((n) => {
      if (n === null) return;
      this.busy.set(false);
      this.selection.set([]);
      this.rows.update((l) => l.filter((r) => !ids.includes(r._id)));
      const noun = this.page()!.noun;
      this.toast.show(`Deleted ${n} ${noun}${n === 1 ? '' : 's'}.`, 'success', {
        label: 'Undo',
        run: () => this.data.restore(this.moduleId(), this.pageId(), removed).then(() => this.reload(), (e) => this.toast.show(e.message, 'danger')),
      });
    });
  }
}
