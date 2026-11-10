import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { PaneAction, PaneTab } from '../core/models';
import { readPref, writePref } from '../core/storage';
import { IconComponent } from './icon';

/** What the page knows that decides which commands are available. */
/** One switch in the pane's Pin menu. */
export interface PinOption { id: string; label: string; hint: string; on: boolean }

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
          <div class="ap-tabrow">
          <ng-content select="[apTabsStart]" />
          <div class="ap-tabs" role="tablist" [attr.aria-label]="label() + ' action tabs'" (keydown)="tabKey($event)">
            @for (t of tabs(); track t.name; let i = $index) {
              <button type="button" role="tab" class="ap-tab" [id]="'ap-tab-' + i" [class.on]="i === active() && showRibbon()"
                [attr.aria-selected]="i === active()" [attr.aria-expanded]="i === active() && showRibbon()" [attr.aria-controls]="'ap-panel'"
                [attr.tabindex]="i === active() ? 0 : -1" (click)="pick(i)">{{ t.name }}</button>
            }
          </div>
          <!-- Sub pane (the options under the tabs): open or close it, pin or unpin it -->
          <div class="ap-sub-ctl" role="group" aria-label="Options under the tabs">
            <button type="button" class="ab-btn ab-icon ap-sub-open" (click)="toggleSub()" [attr.aria-expanded]="showRibbon()" aria-controls="ap-panel"
              [attr.aria-label]="showRibbon() ? 'Close the options under the tabs' : 'Open the options under the tabs'"
              [attr.title]="showRibbon() ? 'Close the options' : 'Open the options'">
              <inf-icon [name]="showRibbon() ? 'chevron-up' : 'chevron-down'" [size]="16" />
            </button>
            <button type="button" class="ab-btn ab-icon ap-sub-pin" [class.on]="subPinned()" (click)="toggleSubPin()" [attr.aria-pressed]="subPinned()"
              [attr.aria-label]="subPinned() ? 'Unpin the options under the tabs' : 'Pin the options under the tabs'"
              [attr.title]="subPinned() ? 'Options pinned: they stay open while you scroll. Click to unpin.' : 'Options unpinned: they hide while you scroll; the tabs stay. Click to pin.'">
              <inf-icon name="pin" [size]="15" />
            </button>
          </div>
          @if (pins().length) {
            <div class="ap-pin-wrap" (focusout)="pinBlur($event)" (keydown.escape)="closePins(true)">
              <button #pinBtn type="button" class="ab-btn ap-pin-btn" [class.on]="anyPinned()" (click)="pinOpen.set(!pinOpen())"
                aria-haspopup="menu" [attr.aria-expanded]="pinOpen()" aria-label="Pin or unpin" title="Pin or unpin parts of this page">
                <inf-icon name="pin" [size]="16" /><span>Pin</span><inf-icon class="ap-pin-caret" name="chevron-down" [size]="13" />
              </button>
              @if (pinOpen()) {
                <div class="ap-pin-menu" role="menu" aria-label="Pin or unpin">
                  <p class="ap-pin-head">Keep on screen while scrolling</p>
                  @for (o of pins(); track o.id; let first = $first) {
                    <button type="button" role="menuitemcheckbox" class="ap-pin-item" [attr.aria-checked]="o.on" (click)="pinToggle.emit(o.id)" [attr.autofocus]="first ? '' : null">
                      <span class="ap-pin-text"><b>{{ o.label }}</b><small>{{ o.hint }}</small></span>
                      <span class="ap-switch" [class.on]="o.on" aria-hidden="true"><i></i></span>
                      <span class="ap-pin-state">{{ o.on ? 'Pinned' : 'Unpinned' }}</span>
                    </button>
                  }
                </div>
              }
            </div>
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
          <div class="ap-ribbon-scroll">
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
          @if (ribbonPinnable()) {
            <button type="button" class="ap-ribbon-pin" [class.on]="ribbonPinned()" (click)="ribbonPin.emit()" [attr.aria-pressed]="ribbonPinned()"
              [attr.aria-label]="ribbonPinned() ? 'Unpin these options' : 'Pin these options'"
              [attr.title]="ribbonPinned() ? 'Pinned: these options stay open while you scroll. Click to unpin.' : 'Unpinned: these options hide while you scroll. Click to pin.'">
              <inf-icon name="pin" [size]="15" />
            </button>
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
  /** Shows a pin on the ribbon so the page can keep it open, or let it hide, while scrolling. */
  readonly ribbonPinnable = input(false);
  readonly ribbonPinned = input(true);
  /** True while the page is scrolled and the ribbon is unpinned: the ribbon hides, the tabs stay. */
  readonly autoHide = input(false);
  /** Changes on every scroll movement; a ribbon opened from a tab while hidden folds away again. */
  readonly scrollTick = input(0);
  readonly ribbonPin = output<void>();
  /** Switches for the Pin menu at the end of the bar (header, options, column titles, details ...). */
  readonly pins = input<readonly PinOption[]>([]);
  readonly pinToggle = output<string>();
  protected pinOpen = signal(false);
  protected anyPinned = computed(() => this.pins().some((o) => o.on));
  pinBlur(e: FocusEvent) {
    const next = e.relatedTarget as Node | null;
    if (!next || !(e.currentTarget as HTMLElement).contains(next)) this.pinOpen.set(false);
  }
  closePins(refocus: boolean) {
    if (!this.pinOpen()) return;
    this.pinOpen.set(false);
    if (refocus) setTimeout(() => (document.querySelector('.ap-pin-btn[aria-expanded]') as HTMLElement | null)?.focus());
  }
  /** A tab was clicked while the ribbon was hidden by scrolling: show it until the next scroll. */
  private peek = signal(false);
  private peekAt = 0;

  protected active = signal(0);
  protected open = signal(readPref<boolean>('actionPane.open', true));
  protected query = signal('');
  /*
   * Sub pane pin. Pages that manage it themselves (a 'ribbon' switch in their Pin menu) keep that setting;
   * on every other page the pane remembers it on this device and watches the page scroll itself.
   */
  private external = computed(() => this.pins().find((o) => o.id === 'ribbon'));
  private localPinned = signal(readPref<boolean>('actionPane.subPinned', true));
  private localScrolled = signal(false);
  private localTick = signal(0);
  protected subPinned = computed(() => this.external()?.on ?? this.localPinned());
  private hiding = computed(() => this.external() ? this.autoHide() : !this.localPinned() && this.localScrolled());
  protected showRibbon = computed(() => !!this.query() || (this.open() && (!this.hiding() || this.peek())));
  constructor() {
    // Scrolling folds a peeked ribbon away again. Ignore the first moment after opening it: showing
    // the ribbon changes the bar's height and the browser nudges the scroll position to compensate.
    effect(() => { this.scrollTick(); this.localTick(); this.hiding(); untracked(() => { if (Date.now() - this.peekAt > 600) this.peek.set(false); }); });
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const c = document.getElementById('canvas');
      if (!c) return;
      const onScroll = () => {
        if (this.external()) return;
        const y = c.scrollTop;
        if (y > 120 && !this.localScrolled()) this.localScrolled.set(true);
        else if (y < 8 && this.localScrolled()) this.localScrolled.set(false);
        this.localTick.update((n) => n + 1);
      };
      c.addEventListener('scroll', onScroll, { passive: true });
      destroy.onDestroy(() => c.removeEventListener('scroll', onScroll));
    });
  }
  toggleSub() {
    if (this.showRibbon()) { this.peek.set(false); this.setOpen(false); this.query.set(''); }
    else { this.setOpen(true); if (this.hiding()) { this.peekAt = Date.now(); this.peek.set(true); } }
  }
  toggleSubPin() {
    if (this.external()) { this.pinToggle.emit('ribbon'); return; }
    const v = !this.localPinned();
    this.localPinned.set(v); writePref('actionPane.subPinned', v);
  }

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
    if (this.hiding() && !this.peek()) { this.active.set(i); this.peekAt = Date.now(); this.peek.set(true); if (!this.open()) this.setOpen(true); return; }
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
