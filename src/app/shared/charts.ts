import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { fmtCompact } from '../core/format';
import { toneFor } from '../core/registry';

/* ---------------------------------------------------------------- */
/* Sparkline — a quiet trend hint inside KPI tiles.                  */
/* ---------------------------------------------------------------- */
@Component({
  selector: 'inf-sparkline',
  template: `
    @if (path(); as p) {
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" class="spark" aria-hidden="true">
        <path [attr.d]="p.area" class="spark-area" />
        <path [attr.d]="p.line" class="spark-line" vector-effect="non-scaling-stroke" />
      </svg>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SparklineComponent {
  readonly values = input<number[]>([]);
  protected path = computed(() => {
    const v = this.values();
    if (v.length < 2) return null;
    const max = Math.max(...v), min = Math.min(...v), span = max - min || 1;
    const pts = v.map((y, i) => [(i / (v.length - 1)) * 100, 25 - ((y - min) / span) * 21]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    return { line, area: `${line}L100,28L0,28Z` };
  });
}

/* ---------------------------------------------------------------- */
/* Trend chart — monthly line/area with crosshair + tooltip.         */
/* ---------------------------------------------------------------- */
export interface Series { name: string; values: number[]; }

@Component({
  selector: 'inf-trend-chart',
  template: `
    <div class="chart" (pointerleave)="hover.set(-1)">
      @if (series().length > 1) {
        <div class="chart-legend">
          @for (s of series(); track s.name; let i = $index) {
            <span class="legend-item"><i class="legend-swatch s{{ i }}"></i>{{ s.name }}</span>
          }
        </div>
      }
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart-svg" role="img" [attr.aria-label]="ariaLabel()"
        (pointermove)="onMove($event)">
        <defs>
          <linearGradient id="area-fill-0" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" class="stop-0a" /><stop offset="1" class="stop-0b" />
          </linearGradient>
        </defs>
        @for (g of grid(); track g.y) {
          <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="g.y" [attr.y2]="g.y" class="grid-line" />
          <text [attr.x]="PL - 8" [attr.y]="g.y + 3.5" class="axis-label" text-anchor="end">{{ g.label }}</text>
        }
        @for (l of labels(); track $index; let i = $index) {
          <text [attr.x]="x(i)" [attr.y]="H - 6" class="axis-label" [attr.text-anchor]="i === 0 ? 'start' : i === labels().length - 1 ? 'end' : 'middle'">{{ l }}</text>
        }
        @for (s of paths(); track s.name; let i = $index) {
          @if (i === 0) { <path [attr.d]="s.area" fill="url(#area-fill-0)" class="area" /> }
          <path [attr.d]="s.line" class="line s{{ i }}" />
        }
        @if (hover() >= 0) {
          <line [attr.x1]="x(hover())" [attr.x2]="x(hover())" [attr.y1]="PT" [attr.y2]="H - PB" class="crosshair" />
          @for (s of series(); track s.name; let i = $index) {
            <circle [attr.cx]="x(hover())" [attr.cy]="y(s.values[hover()])" r="4.5" class="dot s{{ i }}" />
          }
        }
      </svg>
      @if (hover() >= 0) {
        <div class="chart-tip" [style.left.%]="(x(hover()) / W) * 100">
          <strong>{{ labels()[hover()] }}</strong>
          @for (s of series(); track s.name; let i = $index) {
            <span><i class="legend-swatch s{{ i }}"></i>{{ s.name }} <b>{{ prefix() }}{{ fmt(s.values[hover()]) }}</b></span>
          }
        </div>
      }
    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrendChartComponent {
  readonly series = input<Series[]>([]);
  readonly labels = input<string[]>([]);
  readonly prefix = input('');
  readonly W = 560; readonly H = 210; readonly PL = 48; readonly PR = 14; readonly PT = 14; readonly PB = 26;
  protected hover = signal(-1);
  protected fmt = fmtCompact;

  private max = computed(() => {
    const m = Math.max(1, ...this.series().flatMap((s) => s.values));
    const mag = Math.pow(10, Math.floor(Math.log10(m)));
    return Math.ceil(m / mag) * mag;
  });
  protected grid = computed(() => [0, 0.5, 1].map((f) => ({ y: this.y(this.max() * f), label: fmtCompact(this.max() * f) })));
  protected paths = computed(() => this.series().map((s) => {
    const pts = s.values.map((v, i) => [this.x(i), this.y(v)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    return { name: s.name, line, area: `${line}L${this.x(s.values.length - 1)},${this.H - this.PB}L${this.PL},${this.H - this.PB}Z` };
  }));
  protected ariaLabel = computed(() => this.series().map((s) => `${s.name}: ${s.values.map((v, i) => `${this.labels()[i]} ${fmtCompact(v)}`).join(', ')}`).join('; '));

  x(i: number) { const n = Math.max(1, this.labels().length - 1); return this.PL + (i / n) * (this.W - this.PL - this.PR); }
  y(v: number) { return this.PT + (1 - v / this.max()) * (this.H - this.PT - this.PB); }

  onMove(e: PointerEvent) {
    const svg = e.currentTarget as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * this.W;
    const n = this.labels().length;
    if (!n) return;
    const i = Math.round(((px - this.PL) / (this.W - this.PL - this.PR)) * (n - 1));
    this.hover.set(Math.max(0, Math.min(n - 1, i)));
  }
}

/* ---------------------------------------------------------------- */
/* Bar list — proportional horizontal bars with labels.              */
/* ---------------------------------------------------------------- */
@Component({
  selector: 'inf-bar-list',
  template: `
    <ul class="bar-list">
      @for (b of bars(); track b.label) {
        <li [attr.title]="b.label + ': ' + b.value + ' (' + b.pct + '%)'">
          <span class="bar-label">@if (status()) {<i class="dot tone-{{ tone(b.label) }}"></i>}{{ b.label }}</span>
          <span class="bar-track"><span class="bar-fill" [class]="status() ? 'bar-fill tone-' + tone(b.label) : 'bar-fill'" [style.width.%]="b.w"></span></span>
          <span class="bar-value">{{ b.value }}<small>{{ b.pct }}%</small></span>
        </li>
      }
    </ul>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarListComponent {
  readonly items = input<{ label: string; value: number }[]>([]);
  /** Colour bars by status tone (reserved status palette, always paired with a label). */
  readonly status = input(true);
  protected tone = toneFor;
  protected bars = computed(() => {
    const items = this.items();
    const max = Math.max(1, ...items.map((i) => i.value));
    const total = items.reduce((a, b) => a + b.value, 0) || 1;
    return items.map((i) => ({ ...i, w: (i.value / max) * 100, pct: Math.round((i.value / total) * 100) }));
  });
}
