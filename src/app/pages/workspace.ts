import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { fmtCell, fmtKpi } from '../core/format';
import { MODULE_MAP, menuGroups } from '../core/registry';
import { WorkbenchService, destinationFor } from '../core/workbench.service';
import { BarListComponent, TrendChartComponent } from '../shared/charts';
import { IconComponent } from '../shared/icon';
import { KpiTileComponent } from '../shared/kpi-tile';
import { PageHeaderComponent } from '../shared/page-header';
import { StatusPillComponent } from '../shared/status-pill';

/** Module workspace: role-oriented overview with KPIs, trend, status mix and a work list. */
@Component({
  selector: 'inf-workspace',
  imports: [RouterLink, IconComponent, PageHeaderComponent, KpiTileComponent, TrendChartComponent, BarListComponent, StatusPillComponent],
  templateUrl: './workspace.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspacePage {
  readonly moduleId = input.required<string>();
  private data = inject(DataService);
  private router = inject(Router);
  private titleSvc = inject(Title);
  protected wb = inject(WorkbenchService);
  protected loading = signal(true);
  protected fmt = fmtCell;

  protected mod = computed(() => MODULE_MAP.get(this.moduleId())!);
  protected ws = computed(() => this.mod().workspace!);
  protected dest = computed(() => destinationFor(['m', this.moduleId()]));
  protected crumbs = computed(() => [{ label: 'Home', route: ['/'] }, { label: this.mod().name, route: ['/m', this.mod().id] }, { label: this.ws().name }]);

  protected kpis = computed(() => {
    this.data.version();
    const m = this.mod();
    return this.ws().kpis.map((k) => ({
      k, value: this.loading() ? '' : fmtKpi(this.data.kpi(m.id, k), k.fmt), trend: this.loading() ? [] : this.data.kpiTrend(m.id, k),
      query: k.where?.field === 'status' && k.where.in.length === 1 ? { status: k.where.in[0] } : null,
    }));
  });
  protected trend = computed(() => {
    this.data.version();
    if (this.loading()) return null;
    const t = this.ws().trend;
    const s = this.data.monthly(this.mod().id, t.page, t.date, t.value, 6);
    const col = this.data.page(this.mod().id, t.page)?.columns.find((c) => c.key === t.value);
    return { labels: s.labels, series: [{ name: t.label, values: s.values }], money: col?.type === 'money' };
  });
  protected breakdown = computed(() => {
    this.data.version();
    if (this.loading()) return [];
    const b = this.ws().breakdown;
    return this.data.breakdown(this.mod().id, b.page, b.field);
  });
  protected breakdownIsStatus = computed(() => {
    const b = this.ws().breakdown;
    return this.data.page(this.mod().id, b.page)?.columns.find((c) => c.key === b.field)?.type === 'status';
  });
  protected actionPage = computed(() => this.data.page(this.mod().id, this.ws().actions.page)!);
  protected actionRows = computed(() => {
    this.data.version();
    if (this.loading()) return [];
    const a = this.ws().actions;
    return this.data.rows(this.mod().id, a.page).filter((r) => a.in.includes(String(r[a.field]))).slice(0, 8);
  });
  protected actionCols = computed(() => this.actionPage().columns.filter((c) => !c.hidden).slice(0, 5));
  protected actionTotal = computed(() => {
    this.data.version();
    const a = this.ws().actions;
    return this.loading() ? 0 : this.data.rows(this.mod().id, a.page).filter((r) => a.in.includes(String(r[a.field]))).length;
  });
  protected groups = computed(() => {
    return menuGroups(this.mod());
  });

  constructor() {
    effect(() => {
      const m = this.mod();
      this.titleSvc.setTitle(`${m.workspace!.name} | SIS Infinity`);
      this.loading.set(true);
      const pages = new Set([m.workspace!.trend.page, m.workspace!.breakdown.page, m.workspace!.actions.page, ...m.workspace!.kpis.map((k) => k.page)]);
      Promise.all([...pages].map((p) => this.data.load(m.id, p))).then(() => { if (this.mod() === m) this.loading.set(false); });
    });
  }

  openRow(id: string) { this.router.navigate(['/m', this.mod().id, this.ws().actions.page, id]); }
}
