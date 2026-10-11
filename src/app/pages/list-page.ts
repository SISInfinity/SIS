import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { BreadcrumbService } from '../core/breadcrumb.service';
import { DataService } from '../core/data.service';
import { PermissionsService } from '../core/permissions.service';
import { Row } from '../core/models';
import { MODULE_MAP } from '../core/registry';
import { ToastService } from '../core/toast.service';
import { destinationFor } from '../core/workbench.service';
import { DataGridComponent } from '../shared/data-grid';
import { IconComponent } from '../shared/icon';
import { Crumb, PageHeaderComponent } from '../shared/page-header';

/** List page: one template for every entity in every module. */
@Component({
  selector: 'inf-list-page',
  imports: [RouterLink, IconComponent, PageHeaderComponent, DataGridComponent],
  template: `
    @if (page(); as p) {
      <div class="page page-list">
        <inf-page-header [crumbs]="crumbs()" [title]="p.name" [favorite]="dest()">
          @if (selection().length && canChange()) {
            <button type="button" class="btn btn-danger-ghost" (click)="deleteSelected()" [disabled]="busy()">
              <inf-icon name="trash" [size]="15" /> Delete {{ selection().length }}
            </button>
          }
          <button type="button" class="btn btn-secondary" (click)="reload()" [disabled]="loading()" title="Refresh"><inf-icon name="refresh" [size]="15" /> Refresh</button>
          @if (canChange()) {
            <a class="btn btn-primary" [routerLink]="['/m', moduleId(), pageId(), 'new']" title="New (Alt+N)"><inf-icon name="plus" [size]="15" /> New {{ p.noun }}</a>
          }
        </inf-page-header>
        @if (!canChange()) { <div class="banner tone-info view-only" role="note"><inf-icon name="lock" [size]="16" /><span>View only. Only a Super Admin can make changes here.</span></div> }
        <div class="card card-flush grid-card">
          <inf-data-grid [gridId]="moduleId() + '/' + pageId()" [columns]="p.columns" [rows]="rows()" [loading]="loading()" [noun]="p.noun"
            [initialStatus]="status() ?? ''" (open)="open($event)" (selectionChange)="selection.set($event)" />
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

  private data = inject(DataService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private titleSvc = inject(Title);
  private trail = inject(BreadcrumbService);
  private perms = inject(PermissionsService);
  protected canChange = computed(() => this.perms.canChange(this.moduleId(), this.pageId()));

  protected mod = computed(() => MODULE_MAP.get(this.moduleId()));
  protected page = computed(() => this.mod()?.pages.find((p) => p.id === this.pageId()));
  protected dest = computed(() => destinationFor(['m', this.moduleId(), this.pageId()]));
  protected crumbs = computed<Crumb[]>(() => {
    const m = this.mod()!;
    return [{ label: 'Home', route: ['/'] }, { label: m.name, route: m.workspace ? ['/m', m.id] : undefined }, { label: this.page()?.name ?? '' }];
  });
  protected rows = signal<Row[]>([]);
  protected loading = signal(true);
  protected busy = signal(false);
  protected selection = signal<string[]>([]);

  constructor() {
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
    });
  }

  reload() { this.fetch(this.moduleId(), this.pageId()); }

  open(r: Row) { this.router.navigate(['/m', this.moduleId(), this.pageId(), r._id]); }

  deleteSelected() {
    if (!this.canChange()) return;
    const ids = this.selection();
    const removed = this.rows().filter((r) => ids.includes(r._id));
    this.busy.set(true);
    this.data.remove(this.moduleId(), this.pageId(), ids).then((n) => {
      this.busy.set(false);
      this.selection.set([]);
      this.rows.update((l) => l.filter((r) => !ids.includes(r._id)));
      const noun = this.page()!.noun;
      this.toast.show(`Deleted ${n} ${noun}${n === 1 ? '' : 's'}.`, 'success', {
        label: 'Undo',
        run: () => Promise.all(removed.map((r) => this.data.save(this.moduleId(), this.pageId(), r))).then(() => this.reload()),
      });
    });
  }
}
