import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { BreadcrumbService, Crumb } from '../core/breadcrumb.service';
import { Destination } from '../core/models';
import { WorkbenchService } from '../core/workbench.service';
import { IconComponent } from './icon';

export type { Crumb };

@Component({
  selector: 'inf-page-header',
  imports: [IconComponent],
  template: `
    @if (bare()) { <h1 class="sr-only">{{ title() }}</h1> } @else {
    <div class="page-head">
      <div class="page-title">
        <h1>{{ title() }}</h1>
        <ng-content select="[titleExtra]" />
        @if (favorite(); as f) {
          <button type="button" class="star-btn" [class.on]="isFav()" (click)="wb.toggleFavorite(f)"
            [attr.aria-pressed]="isFav()" [attr.aria-label]="isFav() ? 'Remove from favorites' : 'Add to favorites'" [title]="isFav() ? 'Remove from favorites' : 'Add to favorites'">
            <inf-icon [name]="isFav() ? 'star-filled' : 'star'" [size]="17" />
          </button>
        }
      </div>
      <div class="page-actions"><ng-content /></div>
    </div>
    @if (subtitle()) { <p class="page-sub">{{ subtitle() }}</p> }
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'page-header', '[class.ph-bare]': 'bare()' },
})
export class PageHeaderComponent {
  protected wb = inject(WorkbenchService);
  readonly crumbs = input<Crumb[]>([]);
  readonly title = input('');
  readonly subtitle = input('');
  readonly favorite = input<Destination | null>(null);
  /** Keep the breadcrumb and an accessible heading but show no title row (pages that lead with the action pane). */
  readonly bare = input(false);
  private trail = inject(BreadcrumbService);
  constructor() { effect(() => this.trail.set(this.crumbs())); }
  protected isFav = computed(() => { const f = this.favorite(); return !!f && this.wb.favorites().some((x) => x.key === f.key); });
}
