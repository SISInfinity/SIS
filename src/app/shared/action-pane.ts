import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { PaneAction, PaneTab } from '../core/models';
import { readPref, writePref } from '../core/storage';
import { IconComponent } from './icon';

/** What the page knows that decides which commands are available. */
export interface PaneContext {
  mode: 'list' | 'record';
  /** Selected rows on a list; 1 on a saved record, 0 on a new one. */
  records: number;
  canChange: boolean;
  busy?: boolean;
}

/**
 * Action pane: always-visible main commands, then tabs that open a ribbon of grouped commands.
 * Clicking the open tab folds the ribbon away; the choice is remembered on this device.
 * "Find a command" searches every tab.
 */
@Component({
  selector: 'inf-action-pane',
  imports: [IconComponent],
  template: `
    <div class="ap" [class.folded]="!showRibbon()">
      <div class="ap-bar">
        <ng-content select="[apStart]" />
        <div class="ap-quick" role="toolbar" [attr.aria-label]="label() + ' commands'">
          @for (a of visibleQuick(); track a.label) {
            <button type="button" class="ab-btn" [class.ab-primary]="a.primary" [class.ab-danger]="a.danger" [disabled]="!enabled(a)"
              (click)="act.emit(a)" [attr.title]="hint(a)" [attr.aria-label]="a.label"><inf-icon [name]="a.icon" [size]="16" /><span>{{ a.label }}</span></button>
          }
          @if (!context().canChange) { <span class="ab-locked"><inf-icon name="lock" [size]="15" />View only</span> }
        </div>
        @if (tabs().length) {
          <div class="ap-sep" aria-hidden="true"></div>
          <div class="ap-tabs" role="tablist" [attr.aria-label]="label() + ' action tabs'" (keydown)="tabKey($event)">
            @for (t of tabs(); track t.name; let i = $index) {
              <button type="button" role="tab" class="ap-tab" [id]="'ap-tab-' + i" [class.on]="i === active() && showRibbon()"
                [attr.aria-selected]="i === active()" [attr.aria-expanded]="i === active() && showRibbon()" [attr.aria-controls]="'ap-panel'"
                [attr.tabindex]="i === active() ? 0 : -1" (click)="pick(i)">{{ t.name }}</button>
            }
          </div>
          @if (findable()) {
          <label class="ap-find">
            <inf-icon name="search" [size]="14" />
            <input type="search" placeholder="Find a command" aria-label="Find a command" [value]="query()" (input)="query.set($any($event.target).value)"
              (keydown.escape)="query.set('')" />
          </label>
          }
        }
        <ng-content select="[apEnd]" />
      </div>

      @if (showRibbon()) {
        <div class="ap-ribbon" id="ap-panel" [attr.role]="query() ? 'region' : 'tabpanel'"
          [attr.aria-labelledby]="query() ? null : 'ap-tab-' + active()" [attr.aria-label]="query() ? 'Commands matching ' + query() : null">
          @if (query()) {
            @if (matches().length) {
              <div class="ap-group">
                <div class="ap-actions">
                  @for (m of matches(); track m.tab + m.action.label) {
                    <button type="button" class="ap-btn" [disabled]="!enabled(m.action)" (click)="act.emit(m.action); query.set('')" [attr.title]="hint(m.action)">
                      <inf-icon [name]="m.action.icon" [size]="18" /><span>{{ m.action.label }}</span><small>{{ m.tab }}</small>
                    </button>
                  }
                </div>
                <span class="ap-group-label">Matching commands</span>
              </div>
            } @else {
              <p class="ap-none">No command matches “{{ query() }}”.</p>
            }
          } @else {
            @for (g of groups(); track g.name) {
              <div class="ap-group">
                <div class="ap-actions">
                  @for (a of g.actions; track a.label) {
                    <button type="button" class="ap-btn" [class.primary]="a.primary" [disabled]="!enabled(a)" (click)="act.emit(a)" [attr.title]="hint(a)">
                      <inf-icon [name]="a.icon" [size]="18" /><span>{{ a.label }}</span>
                    </button>
                  }
                </div>
                <span class="ap-group-label">{{ g.name }}</span>
              </div>
            }
          }
        </div>
      }
    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActionPaneComponent {
  readonly tabs = input<readonly PaneTab[]>([]);
  readonly quick = input<readonly PaneAction[]>([]);
  readonly context = input.required<PaneContext>();
  /** Names the pane for assistive technology, e.g. "Products". */
  readonly label = input('Page');
  /** Shows the Find a command box. */
  readonly findable = input(true);
  readonly act = output<PaneAction>();

  protected active = signal(0);
  protected open = signal(readPref<boolean>('actionPane.open', true));
  protected query = signal('');
  protected showRibbon = computed(() => !!this.query() || this.open());

  private fits = (a: PaneAction) => (!a.on || a.on === this.context().mode) && (!a.changes || this.context().canChange);
  protected visibleQuick = computed(() => this.quick().filter(this.fits));
  protected groups = computed(() =>
    (this.tabs()[this.active()]?.groups ?? []).map((g) => ({ ...g, actions: g.actions.filter(this.fits) })).filter((g) => g.actions.length));
  protected matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return [];
    return this.tabs().flatMap((t) => t.groups.flatMap((g) => g.actions.filter((a) => this.fits(a) && `${a.label} ${g.name} ${t.name}`.toLowerCase().includes(q)).map((action) => ({ tab: t.name, action }))));
  });

  enabled(a: PaneAction) {
    const c = this.context();
    if (c.busy) return false;
    if (a.run === 'edit') return c.records === 1;
    return !a.needsRecord || c.records > 0;
  }
  hint(a: PaneAction) {
    if (this.enabled(a)) return a.label;
    if (a.run === 'edit') return 'Select one row to edit';
    return this.context().mode === 'list' ? 'Select rows first' : 'Save the record first';
  }

  pick(i: number) {
    if (i === this.active() && this.open()) this.setOpen(false);
    else { this.active.set(i); this.setOpen(true); }
  }
  private setOpen(v: boolean) { this.open.set(v); writePref('actionPane.open', v); }

  tabKey(e: KeyboardEvent) {
    const n = this.tabs().length;
    let i = this.active();
    if (e.key === 'ArrowRight') i = (i + 1) % n;
    else if (e.key === 'ArrowLeft') i = (i - 1 + n) % n;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = n - 1;
    else return;
    e.preventDefault();
    this.active.set(i);
    this.setOpen(true);
    document.getElementById('ap-tab-' + i)?.focus();
  }
}
