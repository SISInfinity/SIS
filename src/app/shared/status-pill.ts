import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { toneFor } from '../core/registry';

@Component({
  selector: 'inf-status',
  template: `<span class="pill tone-{{ tone() }}"><i aria-hidden="true"></i>{{ value() }}</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusPillComponent {
  readonly value = input<unknown>('');
  protected tone = computed(() => toneFor(this.value()));
}
