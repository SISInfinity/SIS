import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../core/toast.service';
import { IconComponent } from '../shared/icon';

@Component({
  selector: 'inf-toasts',
  imports: [IconComponent],
  template: `
    <div class="toasts" role="status" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast glass tone-{{ t.tone }}">
          <inf-icon [name]="t.tone === 'danger' ? 'alert' : t.tone === 'info' ? 'info' : 'check'" [size]="16" />
          <span>{{ t.text }}</span>
          @if (t.action) { <button type="button" class="btn btn-ghost btn-sm" (click)="t.action.run(); toast.dismiss(t.id)">{{ t.action.label }}</button> }
          <button type="button" class="icon-btn" (click)="toast.dismiss(t.id)" aria-label="Dismiss"><inf-icon name="x" [size]="14" /></button>
        </div>
      }
    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastsComponent {
  protected toast = inject(ToastService);
}
