import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { fmtDate } from '../../core/format';
import { type FieldDef } from '../../core/product-data';
import { gtinValid } from '../../core/product-rules';
import { IconComponent } from '../../shared/icon';
import { StatusPillComponent } from '../../shared/status-pill';

export interface Opt { value: string | number; label: string; group?: string }
let seq = 0;

const LEVEL_HELP: Record<string, string> = {
  Global: 'Global: the same for every company',
  Company: 'Company: set per company the product is released to',
  Site: 'Site: set per site',
  Warehouse: "Warehouse: set for the site's default warehouse",
};

/** Escapes text and applies a little formatting: **bold**, _italic_ and "- " bullets. */
export function miniMarkdown(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|\W)_(.+?)_(?=\W|$)/g, '$1<em>$2</em>');
  const out: string[] = [];
  let list = false;
  for (const line of esc.split('\n')) {
    if (/^\s*-\s+/.test(line)) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(line.replace(/^\s*-\s+/, ''))}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    out.push(line.trim() ? `<p>${inline(line)}</p>` : '');
  }
  if (list) out.push('</ul>');
  return out.join('');
}

/**
 * One product field. Read mode shows the formatted value; edit mode shows the control for the field's kind.
 * Shows the data level, the rule as help, and any error or warning.
 */
@Component({
  selector: 'inf-pfield',
  imports: [IconComponent, StatusPillComponent],
  template: `
    <div class="pf-head">
      <label class="cf-label" [attr.for]="fid">{{ f().label }}@if (required() && editable()) {<span class="req" aria-hidden="true">*</span>}</label>
      <span class="lvl lvl-{{ f().level.toLowerCase() }}" [attr.title]="levelHelp()" [attr.aria-label]="levelHelp()">{{ f().level === 'Warehouse' ? 'WH' : f().level[0] }}</span>
      @if (siteLabel()) { <span class="pf-site">{{ siteLabel() }}</span> }
    </div>
    @if (!editable()) {
      @switch (f().kind) {
        @case ('status') { <div class="cf-value"><inf-status [value]="value()" /></div> }
        @case ('progress') {
          <div class="cf-value pf-progress"><span class="pbar" role="progressbar" [attr.aria-valuenow]="value()" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="f().label"><span [style.width.%]="value()"></span></span><b>{{ value() }}%</b></div>
        }
        @case ('check') { <div class="cf-value pf-bool" [class.yes]="!!value()"><inf-icon [name]="value() ? 'check' : 'x'" [size]="14" />{{ value() ? 'Yes' : 'No' }}</div> }
        @case ('rich') { <div class="cf-value pf-rich" [class.empty]="!value()" [innerHTML]="richHtml()"></div> }
        @case ('chips') { <div class="cf-value pf-chips">@for (c of asList(); track c) {<span class="chip">{{ c }}</span>} @empty {—}</div> }
        @case ('tags') { <div class="cf-value pf-chips">@for (c of tagList(); track c) {<span class="chip tag">{{ c }}</span>} @empty {—}</div> }
        @default { <div class="cf-value" [class.empty]="display() === ''" [class.mono]="mono()" [id]="fid" [attr.title]="lockReason() || null">{{ display() || '—' }}</div> }
      }
      @if (lockReason() && editing() && f().kind !== 'hidden') { <span class="cf-hint pf-lock"><inf-icon name="lock" [size]="12" />{{ lockReason() }}</span> }
    } @else {
      @switch (f().kind) {
        @case ('check') {
          <label class="switch"><input type="checkbox" [id]="fid" [checked]="!!value()" (change)="emit($any($event.target).checked)" [attr.aria-invalid]="!!error()" /><span></span>{{ value() ? 'Yes' : 'No' }}</label>
        }
        @case ('select') {
          <select [id]="fid" (change)="emitSelect($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()">
            @if (!required() || value() == null || value() === '') { <option value="" [selected]="value() == null || value() === ''">{{ required() ? 'Choose…' : 'None' }}</option> }
            @for (o of options(); track o.value) { <option [value]="o.value" [selected]="o.value === value()">{{ o.label }}</option> }
          </select>
        }
        @case ('lookup') {
          <select [id]="fid" (change)="emitSelect($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()">
            <option value="" [selected]="value() == null || value() === ''">{{ required() ? 'Choose…' : 'None' }}</option>
            @for (o of options(); track o.value) { <option [value]="o.value" [selected]="o.value === value()">{{ o.label }}</option> }
          </select>
        }
        @case ('tree') {
          <select [id]="fid" (change)="emitSelect($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()">
            <option value="" [selected]="value() == null">{{ required() ? 'Choose a category…' : 'None' }}</option>
            @for (g of groups(); track g.name) {
              <optgroup [label]="g.name">@for (o of g.items; track o.value) { <option [value]="o.value" [selected]="o.value === value()">{{ o.label }}</option> }</optgroup>
            }
          </select>
        }
        @case ('rich') {
          <div class="rich-tools" role="toolbar" [attr.aria-label]="f().label + ' formatting'">
            <button type="button" class="icon-btn sm" (click)="wrap(ta, '**')" title="Bold" aria-label="Bold"><b>B</b></button>
            <button type="button" class="icon-btn sm" (click)="wrap(ta, '_')" title="Italic" aria-label="Italic"><i>I</i></button>
            <button type="button" class="icon-btn sm" (click)="bullet(ta)" title="Bulleted list" aria-label="Bulleted list"><inf-icon name="log" [size]="14" /></button>
            <span class="muted">{{ len() }} / {{ f().max }}</span>
          </div>
          <textarea #ta [id]="fid" rows="5" [value]="value() ?? ''" [attr.maxlength]="f().max" (input)="emit($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()"></textarea>
        }
        @case ('textarea') {
          <textarea [id]="fid" rows="3" [value]="value() ?? ''" [attr.maxlength]="f().max || null" (input)="emit($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()"></textarea>
        }
        @case ('chips') {
          <div class="chip-picker" role="group" [attr.aria-label]="f().label">
            @for (o of f().options ?? []; track o) {
              <button type="button" class="chip-toggle" [class.on]="asList().includes(o)" [attr.aria-pressed]="asList().includes(o)" (click)="toggleChip(o)">{{ o }}</button>
            }
          </div>
        }
        @case ('tags') {
          <div class="tag-input" [class.invalid]="!!error()">
            @for (t of tagList(); track t; let i = $index) { <span class="chip tag">{{ t }}<button type="button" (click)="removeTag(i)" [attr.aria-label]="'Remove tag ' + t">×</button></span> }
            <input [id]="fid" placeholder="Add a tag and press Enter" (keydown)="tagKey($event)" (blur)="addTag($any($event.target))" [attr.aria-describedby]="descId()" />
          </div>
        }
        @case ('gtin') {
          <div class="pf-input">
            <inf-icon name="tag" [size]="14" />
            <input [id]="fid" inputmode="numeric" autocomplete="off" [value]="value() ?? ''" maxlength="14" placeholder="Scan or type 8, 12, 13 or 14 digits"
              (input)="emit($any($event.target).value.replace(/\\D/g, ''))" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()" class="mono" />
            @if (value()) { <span class="gtin-check" [class.ok]="gtinOk()" [attr.title]="gtinOk() ? 'Check digit is valid' : 'Check digit is not valid'"><inf-icon [name]="gtinOk() ? 'check' : 'alert'" [size]="13" /></span> }
          </div>
        }
        @case ('date') {
          <input [id]="fid" type="date" [value]="value() ?? ''" (change)="emit($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()" />
        }
        @case ('calc') {
          <div class="pf-input">
            <input [id]="fid" type="number" step="any" [value]="value() ?? ''" (change)="emitNumber($any($event.target).value, true)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()" />
            <button type="button" class="calc-auto" [class.on]="!override()" (click)="auto.emit()" [attr.aria-pressed]="!override()" title="Calculate from length × width × height">Auto</button>
          </div>
        }
        @default {
          @if (isNumber()) {
            <div class="pf-input">
              @if (f().kind === 'currency' && unit()) { <span class="pf-unit pre">{{ unit() }}</span> }
              <input [id]="fid" type="number" [step]="step()" [attr.min]="f().min ?? null" [attr.max]="f().maxValue ?? null" [value]="value() ?? ''"
                (change)="emitNumber($any($event.target).value)" [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()" />
              @if (f().kind !== 'currency' && unit()) { <span class="pf-unit">{{ unit() }}</span> }
            </div>
          } @else {
            <input [id]="fid" type="text" [value]="value() ?? ''" [attr.maxlength]="f().max || null" [placeholder]="placeholder()" (input)="emit($any($event.target).value)"
              [attr.aria-invalid]="!!error()" [attr.aria-describedby]="descId()" autocomplete="off" />
          }
        }
      }
      @if (error()) { <span class="field-error" [id]="fid + '-e'">{{ error() }}</span> }
      @else if (warning()) { <span class="field-warn" [id]="fid + '-e'"><inf-icon name="alert" [size]="12" />{{ warning() }}</span> }
      @else if (help()) { <span class="cf-hint" [id]="fid + '-h'">{{ help() }}</span> }
    }
    @if (!editing() && warning()) { <span class="field-warn"><inf-icon name="alert" [size]="12" />{{ warning() }}</span> }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'cfield field pfield', '[class.invalid]': '!!error() && editable()', '[class.wide]': "['rich', 'textarea', 'tags', 'chips'].includes(f().kind)", '[class.locked]': '!!lockReason() && editing()' },
})
export class ProductFieldComponent {
  readonly f = input.required<FieldDef>();
  readonly value = input<unknown>(null);
  readonly editing = input(false);
  readonly lockReason = input('');
  readonly required = input(false);
  readonly error = input('');
  readonly warning = input('');
  readonly options = input<Opt[]>([]);
  readonly unit = input('');
  readonly siteLabel = input('');
  readonly override = input(false);
  readonly valueChange = output<unknown>();
  /** Calculated fields: go back to the automatic value. */
  readonly auto = output<void>();

  protected fid = `pf-${++seq}`;
  protected editable = computed(() => this.editing() && !this.lockReason());
  protected levelHelp = computed(() => LEVEL_HELP[this.f().level]);
  protected mono = computed(() => ['code', 'gtin'].includes(this.f().kind) || ['hsCode', 'mfrPartNo', 'legacyCode'].includes(this.f().key));
  protected isNumber = computed(() => ['int', 'decimal', 'currency', 'percent'].includes(this.f().kind));
  protected step = computed(() => { const s = this.f().scale ?? 0; return s ? String(10 ** -Math.min(s, 4)) : '1'; });
  protected placeholder = computed(() => (this.f().def && !/[|]/.test(this.f().def!) && this.f().def!.length < 40 ? this.f().def! : ''));
  protected help = computed(() => this.f().rule ?? '');
  protected descId = computed(() => (this.error() || this.warning() ? `${this.fid}-e` : this.help() ? `${this.fid}-h` : null));
  protected gtinOk = computed(() => gtinValid(String(this.value() ?? '')));
  protected len = computed(() => String(this.value() ?? '').length);
  protected richHtml = computed(() => miniMarkdown(String(this.value() ?? '')) || '—');
  protected asList = computed(() => (Array.isArray(this.value()) ? (this.value() as string[]) : []));
  protected tagList = computed(() => String(this.value() ?? '').split(',').map((t) => t.trim()).filter(Boolean));
  protected groups = computed(() => {
    const out: { name: string; items: Opt[] }[] = [];
    for (const o of this.options()) {
      let g = out.find((x) => x.name === (o.group ?? ''));
      if (!g) out.push((g = { name: o.group ?? '', items: [] }));
      g.items.push(o);
    }
    return out;
  });
  protected display = computed(() => {
    const v = this.value();
    const f = this.f();
    if (v === null || v === undefined || v === '') return '';
    if (['select', 'lookup', 'tree', 'readonly'].includes(f.kind) && this.options().length) {
      const o = this.options().find((x) => x.value === v);
      if (o) return o.group && f.kind === 'tree' ? `${o.group} › ${o.label}` : o.label;
    }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (f.kind === 'date') return fmtDate(String(v));
    if (f.kind === 'datetime') { const d = new Date(String(v)); return isNaN(d.getTime()) ? String(v) : `${fmtDate(d.toISOString().slice(0, 10))}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; }
    if (typeof v === 'number') {
      const n = v.toLocaleString('en-US', { minimumFractionDigits: f.kind === 'currency' ? 2 : 0, maximumFractionDigits: f.scale ?? 0 });
      if (f.kind === 'currency') return `${this.unit()} ${n}`.trim();
      if (f.kind === 'percent') return `${n}%`;
      return this.unit() ? `${n} ${this.unit()}` : n;
    }
    return String(v);
  });

  emit(v: unknown) { this.valueChange.emit(v); }
  emitSelect(raw: string) {
    if (raw === '') { this.emit(['lookup', 'tree'].includes(this.f().kind) || this.f().sql === 'bigint' ? null : ''); return; }
    const o = this.options().find((x) => String(x.value) === raw);
    this.emit(o ? o.value : raw);
  }
  emitNumber(raw: string, _calc = false) {
    if (raw === '' || raw == null) { this.emit(null); return; }
    const n = Number(raw);
    this.emit(Number.isFinite(n) ? n : null);
  }
  toggleChip(o: string) {
    const cur = this.asList();
    const order = this.f().options ?? [];
    this.emit(cur.includes(o) ? cur.filter((x) => x !== o) : order.filter((x) => x === o || cur.includes(x)));
  }
  protected draftTag = signal('');
  tagKey(e: KeyboardEvent) {
    const el = e.target as HTMLInputElement;
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); this.addTag(el); }
    else if (e.key === 'Backspace' && !el.value && this.tagList().length) this.removeTag(this.tagList().length - 1);
  }
  addTag(el: HTMLInputElement) {
    const t = el.value.replace(/,/g, ' ').trim();
    el.value = '';
    if (!t || this.tagList().some((x) => x.toLowerCase() === t.toLowerCase())) return;
    this.emit([...this.tagList(), t].join(', '));
  }
  removeTag(i: number) { const l = this.tagList(); l.splice(i, 1); this.emit(l.join(', ')); }
  wrap(ta: HTMLTextAreaElement, mark: string) {
    const { selectionStart: a, selectionEnd: b, value } = ta;
    const next = value.slice(0, a) + mark + (value.slice(a, b) || 'text') + mark + value.slice(b);
    this.emit(next.slice(0, this.f().max ?? 4000));
    setTimeout(() => { ta.focus(); ta.setSelectionRange(a + mark.length, (b > a ? b : a + 4) + mark.length); });
  }
  bullet(ta: HTMLTextAreaElement) {
    const { selectionStart: a, value } = ta;
    const start = value.lastIndexOf('\n', a - 1) + 1;
    this.emit((value.slice(0, start) + '- ' + value.slice(start)).slice(0, this.f().max ?? 4000));
    setTimeout(() => { ta.focus(); ta.setSelectionRange(a + 2, a + 2); });
  }
}
