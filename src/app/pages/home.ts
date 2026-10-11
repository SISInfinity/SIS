import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BreadcrumbService } from '../core/breadcrumb.service';
import { DataService } from '../core/data.service';
import { fmtCompact, fmtKpi } from '../core/format';
import { InsightsService } from '../core/insights.service';
import { KpiDef } from '../core/models';
import { moduleRoute } from '../core/nav-index';
import { MODULES } from '../core/registry';
import { SessionService } from '../core/session.service';
import { UiStateService } from '../core/ui-state.service';
import { TrendChartComponent } from '../shared/charts';
import { IconComponent } from '../shared/icon';
import { KpiTileComponent } from '../shared/kpi-tile';

interface HomeKpi { mod: string; def: KpiDef; route: string[]; query?: Record<string, string>; }

const HOME_KPIS: HomeKpi[] = [
  { mod: 'cash-and-bank', def: { label: 'Cash position', page: 'bank-accounts', agg: 'sum', field: 'balance', fmt: 'money' }, route: ['/m', 'cash-and-bank'] },
  { mod: 'accounts-receivable', def: { label: 'Open receivables', page: 'customer-invoices', agg: 'sum', field: 'open', fmt: 'money', goodWhen: 'down' }, route: ['/m', 'accounts-receivable', 'customer-invoices'] },
  { mod: 'accounts-payable', def: { label: 'Invoices to approve', page: 'vendor-invoices', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Pending approval'] }, fmt: 'money', goodWhen: 'down' }, route: ['/m', 'accounts-payable', 'vendor-invoices'], query: { status: 'Pending approval' } },
  { mod: 'sales-and-distribution', def: { label: 'Open sales orders', page: 'sales-orders', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Open order', 'Confirmed', 'Picked'] }, fmt: 'money' }, route: ['/m', 'sales-and-distribution', 'sales-orders'] },
  { mod: 'inventory-management', def: { label: 'Inventory value', page: 'on-hand', agg: 'sum', field: 'value', fmt: 'money' }, route: ['/m', 'inventory-management', 'on-hand'] },
  { mod: 'production-control', def: { label: 'Production in progress', page: 'production-orders', agg: 'count', where: { field: 'status', in: ['Released', 'Started'] }, fmt: 'number' }, route: ['/m', 'production-control', 'production-orders'] },
];

@Component({
  selector: 'inf-home',
  imports: [RouterLink, IconComponent, KpiTileComponent, TrendChartComponent],
  templateUrl: './home.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  private data = inject(DataService);
  private insights = inject(InsightsService);
  private router = inject(Router);
  protected ui = inject(UiStateService);
  protected session = inject(SessionService);
  protected loading = signal(true);
  protected moduleRoute = moduleRoute;

  protected greeting = (() => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; })();
  protected today = new Date(2026, 9, 11).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  protected kpis = computed(() => {
    this.data.version();
    if (this.loading()) return HOME_KPIS.map((k) => ({ ...k, value: '', trend: [] as number[] }));
    return HOME_KPIS.map((k) => ({ ...k, value: fmtKpi(this.data.kpi(k.mod, k.def), k.def.fmt), trend: this.data.kpiTrend(k.mod, k.def) }));
  });

  protected cards = computed(() => { this.data.version(); return this.loading() ? [] : this.insights.homeCards(); });

  protected flow = computed(() => {
    this.data.version();
    if (this.loading()) return null;
    const ar = this.data.monthly('accounts-receivable', 'customer-invoices', 'date', 'amount', 4);
    const ap = this.data.monthly('accounts-payable', 'vendor-invoices', 'date', 'amount', 4);
    return { labels: ar.labels, series: [{ name: 'Customer invoices', values: ar.values }, { name: 'Vendor invoices', values: ap.values }] };
  });

  /** Cross-module work queue built from each workspace's action list. */
  protected queue = computed(() => {
    this.data.version();
    if (this.loading()) return [];
    return MODULES.filter((m) => m.workspace).map((m) => {
      const a = m.workspace!.actions;
      const n = this.data.rows(m.id, a.page).filter((r) => a.in.includes(String(r[a.field]))).length;
      return { label: a.label, module: m.name, icon: m.icon, count: n, route: ['/m', m.id, a.page], query: a.field === 'status' && a.in.length === 1 ? { status: a.in[0] } : null };
    }).filter((x) => x.count > 0).sort((a, b) => b.count - a.count).slice(0, 7);
  });

  protected tiles = computed(() => {
    this.data.version();
    return MODULES.map((m) => {
      const k = m.workspace?.kpis[0];
      let figure = '';
      if (!this.loading()) {
        if (k) figure = `${fmtKpi(this.data.kpi(m.id, k), k.fmt)} ${k.label.toLowerCase()}`;
        else { const rows = this.data.rows(m.id, m.pages[0].id); figure = `${rows.length.toLocaleString()} ${m.pages[0].name.toLowerCase()}`; }
      }
      return { m, figure };
    });
  });

  protected compact = fmtCompact;

  constructor() {
    inject(BreadcrumbService).set([{ label: 'Home' }]);
    const needed = [...new Set([
      ...HOME_KPIS.map((k) => `${k.mod}|${k.def.page}`),
      ...MODULES.flatMap((m) => m.workspace ? [`${m.id}|${m.workspace.actions.page}`, `${m.id}|${m.workspace.kpis[0].page}`] : [`${m.id}|${m.pages[0].id}`]),
      'accounts-receivable|customer-invoices', 'accounts-payable|vendor-invoices', 'inventory-management|on-hand', 'cash-and-bank|bank-transactions',
    ])];
    Promise.all(needed.map((k) => { const [m, p] = k.split('|'); return this.data.load(m, p); })).then(() => this.loading.set(false));
  }

  go(route: string[], query?: Record<string, string> | null) { this.router.navigate(route, { queryParams: query ?? undefined }); }
}
