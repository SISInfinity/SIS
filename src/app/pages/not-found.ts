import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BreadcrumbService } from '../core/breadcrumb.service';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'inf-not-found',
  imports: [RouterLink],
  template: `
    <div class="page">
      <div class="empty empty-page">
        <h1>This page doesn't exist</h1>
        <p>Check the address, or find what you need with search (Ctrl+K).</p>
        <a class="btn btn-primary" routerLink="/">Go to Home</a>
      </div>
    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotFoundPage {
  constructor() { inject(BreadcrumbService).set([{ label: 'Home', route: ['/'] }, { label: 'Page not found' }]); }
}
