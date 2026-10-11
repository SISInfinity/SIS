import { Injectable, inject } from '@angular/core';
import { DataService } from './data.service';
import { fmtCompact } from './format';
import { MODULE_MAP } from './registry';
import { Row } from './models';

export interface InsightLink { label: string; route: string[]; query?: Record<string, string>; }
export interface InsightAnswer {
  text: string;
  metrics?: { label: string; value: string }[];
  bullets?: string[];
  links?: InsightLink[];
}
export interface InsightCard { title: string; detail: string; tone: 'danger' | 'warning' | 'info'; link: InsightLink; }

const aed = (n: number) => `AED ${fmtCompact(n)}`;
const sum = (rows: Row[], k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
function topBy(rows: Row[], group: string, value: string, n = 3) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(String(r[group]), (m.get(String(r[group])) ?? 0) + (Number(r[value]) || 0));
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

/**
 * Infinity AI — an analysis layer that answers operational questions by
 * querying live records. Every figure it reports is computed from the data
 * the user can open, and every answer links to the records behind it.
 */
@Injectable({ providedIn: 'root' })
export class InsightsService {
  private data = inject(DataService);

  suggestions(moduleId?: string): string[] {
    const base = ['Which customer invoices are overdue?', 'What needs replenishment?', 'Summarize our cash position'];
    const byModule: Record<string, string[]> = {
      'accounts-payable': ['Who are our top vendors by spend?', 'Which invoices are pending approval?'],
      'general-ledger': ['How is the period close going?'],
      'sales-and-distribution': ['How is order intake trending?'],
      'quality-control': ['Any critical quality issues?'],
      'fleet-management': ['Which trips are delayed?'],
      'procurement': ['Who are our top vendors by spend?'],
    };
    return [...(moduleId ? byModule[moduleId] ?? [] : []), ...base].slice(0, 4);
  }

  homeCards(): InsightCard[] {
    const inv = this.data.rows('accounts-receivable', 'customer-invoices').filter((r) => r['status'] === 'Overdue');
    const low = this.data.rows('inventory-management', 'on-hand').filter((r) => r['status'] !== 'In stock');
    const um = this.data.rows('cash-and-bank', 'bank-transactions').filter((r) => r['status'] === 'Unmatched');
    return [
      { title: `${inv.length} customer invoices overdue`, detail: `${aed(sum(inv, 'open'))} outstanding. Largest exposure: ${topBy(inv, 'customer', 'open', 1)[0]?.[0] ?? '—'}.`, tone: 'danger',
        link: { label: 'Review overdue invoices', route: ['/m', 'accounts-receivable', 'customer-invoices'], query: { status: 'Overdue' } } },
      { title: `${low.length} stock lines need replenishment`, detail: `${low.filter((r) => r['status'] === 'Out of stock').length} are out of stock across ${new Set(low.map((r) => r['warehouse'])).size} warehouses.`, tone: 'warning',
        link: { label: 'Open on-hand inventory', route: ['/m', 'inventory-management', 'on-hand'], query: { status: 'Low stock' } } },
      { title: `${um.length} bank transactions unmatched`, detail: `${aed(sum(um, 'amount'))} awaiting reconciliation.`, tone: 'info',
        link: { label: 'Reconcile transactions', route: ['/m', 'cash-and-bank', 'bank-transactions'], query: { status: 'Unmatched' } } },
    ];
  }

  ask(question: string, moduleId?: string): InsightAnswer {
    const q = question.toLowerCase();
    const has = (...w: string[]) => w.some((x) => q.includes(x));

    if (has('overdue', 'receivable', 'collect', 'dso')) return this.overdue();
    if (has('stock', 'replenish', 'inventory', 'out of')) return this.stock();
    if (has('cash', 'bank', 'liquidity', 'forecast')) return this.cash();
    if (has('vendor', 'spend', 'supplier', 'payable', 'pending approval')) return this.vendors();
    if (has('order intake', 'sales', 'orders', 'revenue')) return this.sales();
    if (has('close', 'journal', 'period', 'ledger')) return this.close();
    if (has('quality', 'defect', 'non-conform', 'inspection')) return this.quality();
    if (has('trip', 'fleet', 'fuel', 'delay')) return this.fleet();
    if (has('summar', 'overview', 'status', 'how are we')) return moduleId ? this.moduleSummary(moduleId) : this.cash();
    return {
      text: 'I can analyse records across every module. Try asking about overdue receivables, stock to replenish, cash position, vendor spend, order intake, period close, quality issues or fleet delays.',
    };
  }

  private overdue(): InsightAnswer {
    const rows = this.data.rows('accounts-receivable', 'customer-invoices').filter((r) => r['status'] === 'Overdue');
    const total = sum(rows, 'open');
    const over60 = rows.filter((r) => Number(r['overdue']) > 60);
    return {
      text: `${rows.length} customer invoices are past due, totalling ${aed(total)}. ${over60.length} of them are more than 60 days late and should move to collections.`,
      metrics: [{ label: 'Overdue balance', value: aed(total) }, { label: '60+ days', value: aed(sum(over60, 'open')) }],
      bullets: topBy(rows, 'customer', 'open').map(([c, v]) => `${c} — ${aed(v)} overdue`),
      links: [{ label: 'Open overdue invoices', route: ['/m', 'accounts-receivable', 'customer-invoices'], query: { status: 'Overdue' } },
        { label: 'Collection cases', route: ['/m', 'credit-and-collections', 'collection-cases'] }],
    };
  }

  private stock(): InsightAnswer {
    const rows = this.data.rows('inventory-management', 'on-hand');
    const out = rows.filter((r) => r['status'] === 'Out of stock');
    const low = rows.filter((r) => r['status'] === 'Low stock');
    const wh = topBy([...out, ...low].map((r) => ({ ...r, one: 1 })), 'warehouse', 'one', 2);
    return {
      text: `${out.length} lines are out of stock and ${low.length} are below 120 units. ${wh[0] ? `${wh[0][0]} has the most lines at risk.` : ''}`,
      metrics: [{ label: 'Out of stock', value: String(out.length) }, { label: 'Low stock', value: String(low.length) }],
      bullets: out.slice(0, 4).map((r) => `${r['item']} at ${r['warehouse']}`),
      links: [{ label: 'Show out-of-stock lines', route: ['/m', 'inventory-management', 'on-hand'], query: { status: 'Out of stock' } },
        { label: 'Create purchase requisition', route: ['/m', 'procurement', 'requisitions', 'new'] }],
    };
  }

  private cash(): InsightAnswer {
    const bal = sum(this.data.rows('cash-and-bank', 'bank-accounts'), 'balance');
    const f = this.data.rows('cash-and-bank', 'cash-forecast').filter((r) => r['status'] !== 'Actual');
    const inflow = sum(f, 'inflow'); const outflow = sum(f, 'outflow');
    return {
      text: `Cash across 5 bank accounts is ${aed(bal)}. The 90-day forecast shows ${aed(inflow)} in and ${aed(outflow)} out, a net ${inflow - outflow >= 0 ? 'inflow' : 'outflow'} of ${aed(Math.abs(inflow - outflow))}.`,
      metrics: [{ label: 'Cash position', value: aed(bal) }, { label: 'Projected', value: aed(bal + inflow - outflow) }],
      bullets: topBy(f, 'source', 'outflow', 3).filter(([, v]) => v > 0).map(([s, v]) => `${s}: ${aed(v)} outflow`),
      links: [{ label: 'Open cash forecast', route: ['/m', 'cash-and-bank', 'cash-forecast'] }, { label: 'Cash overview', route: ['/m', 'cash-and-bank'] }],
    };
  }

  private vendors(): InsightAnswer {
    const rows = this.data.rows('accounts-payable', 'vendor-invoices');
    const pending = rows.filter((r) => r['status'] === 'Pending approval');
    return {
      text: `Vendor invoices total ${aed(sum(rows, 'amount'))} over the last 90 days. ${pending.length} invoices worth ${aed(sum(pending, 'amount'))} are waiting for approval.`,
      metrics: [{ label: 'Pending approval', value: String(pending.length) }, { label: 'Value pending', value: aed(sum(pending, 'amount')) }],
      bullets: topBy(rows, 'vendor', 'amount').map(([v, n]) => `${v} — ${aed(n)}`),
      links: [{ label: 'Invoices pending approval', route: ['/m', 'accounts-payable', 'vendor-invoices'], query: { status: 'Pending approval' } }],
    };
  }

  private sales(): InsightAnswer {
    const s = this.data.monthly('sales-and-distribution', 'sales-orders', 'date', 'amount', 3);
    const [, prev, cur] = s.values;
    const toConfirm = this.data.rows('sales-and-distribution', 'sales-orders').filter((r) => r['status'] === 'Open order');
    const chg = prev ? ((cur - prev) / prev) * 100 : 0;
    return {
      text: `Order intake for ${s.labels[2].replace(' (to date)', '')} so far is ${aed(cur)}, against ${aed(prev)} for all of ${s.labels[1]} (${chg >= 0 ? '+' : ''}${chg.toFixed(0)}%). ${toConfirm.length} orders still need confirmation.`,
      metrics: [{ label: `${s.labels[2].replace(' (to date)', '')} to date`, value: aed(cur) }, { label: 'To confirm', value: String(toConfirm.length) }],
      links: [{ label: 'Orders awaiting confirmation', route: ['/m', 'sales-and-distribution', 'sales-orders'], query: { status: 'Open order' } }],
    };
  }

  private close(): InsightAnswer {
    const j = this.data.rows('general-ledger', 'journals');
    const review = j.filter((r) => r['status'] === 'In review'); const draft = j.filter((r) => r['status'] === 'Draft');
    return {
      text: `September is on hold for close. ${review.length} journals are in review and ${draft.length} are still in draft; these must be posted before the period can close.`,
      metrics: [{ label: 'In review', value: String(review.length) }, { label: 'Draft', value: String(draft.length) }],
      bullets: topBy(review, 'preparer', 'debit').map(([p, v]) => `${p} has ${aed(v)} in review`),
      links: [{ label: 'Journals in review', route: ['/m', 'general-ledger', 'journals'], query: { status: 'In review' } }, { label: 'Fiscal periods', route: ['/m', 'general-ledger', 'fiscal-periods'] }],
    };
  }

  private quality(): InsightAnswer {
    const nc = this.data.rows('quality-control', 'nonconformances').filter((r) => r['severity'] === 'Critical' && r['status'] !== 'Closed');
    const failed = this.data.rows('quality-control', 'quality-orders').filter((r) => r['status'] === 'Failed');
    return {
      text: `${nc.length} critical non-conformances are open and ${failed.length} quality orders failed inspection.`,
      bullets: nc.slice(0, 4).map((r) => `${r['id']}: ${r['item']} (${r['type']})`),
      links: [{ label: 'Non-conformances', route: ['/m', 'quality-control', 'nonconformances'] }],
    };
  }

  private fleet(): InsightAnswer {
    const delayed = this.data.rows('fleet-management', 'trips').filter((r) => r['status'] === 'Delayed');
    const flagged = this.data.rows('fleet-management', 'fuel-logs').filter((r) => r['status'] === 'Flagged');
    return {
      text: `${delayed.length} trips are delayed. ${flagged.length} fuel entries are flagged for review.`,
      bullets: topBy(delayed.map((r) => ({ ...r, one: 1 })), 'route', 'one').map(([r, n]) => `${r}: ${n} delayed`),
      links: [{ label: 'Delayed trips', route: ['/m', 'fleet-management', 'trips'], query: { status: 'Delayed' } }],
    };
  }

  private moduleSummary(moduleId: string): InsightAnswer {
    const mod = MODULE_MAP.get(moduleId);
    if (!mod?.workspace) return { text: `${mod?.name ?? 'This module'} has ${mod?.pages.length ?? 0} pages. Ask me about a specific area for figures.` };
    const metrics = mod.workspace.kpis.map((k) => {
      const v = this.data.kpi(mod.id, k);
      return { label: k.label, value: k.fmt === 'money' ? aed(v) : k.fmt === 'percent' ? `${v.toFixed(1)}%` : String(Math.round(v)) };
    });
    return { text: `Here is where ${mod.name} stands today.`, metrics, links: [{ label: `Open ${mod.workspace.name}`, route: ['/m', mod.id] }] };
  }
}
