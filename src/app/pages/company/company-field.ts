import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { fmtDate } from '../../core/format';

let seq = 0;

/**
 * One labelled field. Read mode shows the value as text; edit mode shows the
 * matching control. Used by detail forms that switch between reading and editing.
 */
@Component({
  selector: 'inf-cfield',
  template: `
    <label class="cf-label" [attr.for]="fid">{{ label() }}@if (required() && editing()) {<span class="req" aria-hidden="true">*</span>}</label>
    @if (!editing() || locked()) {
      <div class="cf-value" [class.empty]="!value()" [class.mono]="mono()" [id]="fid">{{ display() || '—' }}</div>
    } @else if (type() === 'select') {
      <select [id]="fid" [value]="value()" (change)="value.set($any($event.target).value)" [attr.aria-invalid]="!!error()">
        @for (o of options(); track o) { <option [value]="o" [selected]="o === value()">{{ o || 'None' }}</option> }
      </select>
    } @else {
      <input [id]="fid" [type]="type() === 'date' ? 'date' : 'text'" [value]="value()" (input)="value.set($any($event.target).value)"
        [attr.placeholder]="placeholder() || null" [attr.maxlength]="maxLength() || null" [attr.aria-invalid]="!!error()"
        [attr.aria-describedby]="error() ? fid + '-e' : null" [class.mono]="mono()" autocomplete="off" />
    }
    @if (error() && editing()) { <span class="field-error" [id]="fid + '-e'">{{ error() }}</span> }
    @else if (hint() && editing()) { <span class="cf-hint">{{ hint() }}</span> }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'cfield field', '[class.invalid]': '!!error() && editing()', '[class.wide]': 'wide()' },
})
export class CompanyFieldComponent {
  readonly label = input.required<string>();
  readonly value = model<string>('');
  readonly editing = input(false);
  /** Shown read-only even while the form is in edit mode (keys, system values). */
  readonly locked = input(false);
  readonly type = input<'text' | 'select' | 'date'>('text');
  readonly options = input<readonly string[]>([]);
  readonly required = input(false);
  readonly error = input('');
  readonly placeholder = input('');
  readonly maxLength = input(0);
  readonly mono = input(false);
  readonly wide = input(false);
  /** Short rule shown under the control in edit mode, e.g. "Required if VAT registered". */
  readonly hint = input('');
  protected fid = `cf-${++seq}`;
  protected display = computed(() => (this.type() === 'date' ? fmtDate(this.value()) : this.value()));
}
