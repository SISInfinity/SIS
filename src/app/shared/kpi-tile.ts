import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SparklineComponent } from './charts';

/** Headline metric with a 16-week trend hint. */
@Component({
  selector: 'inf-kpi',
  imports: [SparklineComponent, RouterLink],
  template: `
    @if (loading()) {
      <div class="kpi" aria-hidden="true"><span class="sk sk-label"></span><span class="sk sk-value"></span><span class="sk sk-spark"></span></div>
    } @else {
      <a class="kpi" [routerLink]="route()" [queryParams]="query()">
        <span class="kpi-label">{{ label() }}</span>
        <span class="kpi-value">{{ value() }}</span>
        @if (trend().length > 1) {
          <span class="kpi-foot">
            <inf-sparkline [values]="trend()" />
            @if (delta(); as d) { <span class="kpi-delta" [class.good]="d.good" [class.bad]="!d.good" title="Last two weeks against the average of the previous fourteen">{{ d.text }}</span> }
          </span>
        }
      </a>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'kpi-host' },
})
export class KpiTileComponent {
  readonly label = input('');
  readonly value = input('');
  readonly trend = input<number[]>([]);
  readonly goodWhen = input<'up' | 'down'>('up');
  readonly loading = input(false);
  readonly route = input<string[]>([]);
  readonly query = input<Record<string, string> | null>(null);

  /** Change of the latest two-week bucket against the average of the previous ones. */
  protected delta = computed(() => {
    const t = this.trend();
    if (t.length < 3) return null;
    const last = t[t.length - 1];
    const prev = t.slice(0, -1);
    // Only compare when there is enough history for the comparison to mean something.
    if (prev.filter((v) => v > 0).length < prev.length - 1) return null;
    const avg = prev.reduce((a, b) => a + b, 0) / prev.length;
    if (!avg) return null;
    const pct = ((last - avg) / avg) * 100;
    if (Math.abs(pct) < 1) return { text: 'Flat', good: true };
    const up = pct > 0;
    return { text: `${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}%`, good: up === (this.goodWhen() === 'up') };
  });
}
