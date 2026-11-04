import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { DataService } from '../core/data.service';
import { PermissionsService } from '../core/permissions.service';
import { NAV_INDEX, score } from '../core/nav-index';
import { findPage } from '../core/registry';
import { GO_SHORTCUTS } from '../core/shortcuts';
import { UiStateService } from '../core/ui-state.service';
import { WorkbenchService, destinationFor } from '../core/workbench.service';
import { IconComponent } from '../shared/icon';

interface Cmd { id: string; group: 'Actions' | 'Go to' | 'Records'; label: string; code?: string; hint?: string; icon: string; keys?: string; run: () => void; }

@Component({
  selector: 'inf-command-palette',
  imports: [IconComponent],
  template: `
    @if (ui.paletteOpen()) {
      <div class="scrim" (click)="close()"></div>
      <div class="palette glass" role="dialog" aria-modal="true" aria-label="Search and commands" (keydown)="onKey($event)">
        <div class="palette-input">
          <inf-icon name="search" [size]="18" />
          <input #input type="text" [value]="q()" (input)="q.set($any($event.target).value); cursor.set(0)" placeholder="Search pages and records, or run a command"
            role="combobox" aria-expanded="true" aria-controls="palette-list" [attr.aria-activedescendant]="'pc-' + cursor()" aria-label="Search or run a command" />
          <kbd>Esc</kbd>
        </div>
        <div class="palette-list" id="palette-list" role="listbox">
          @for (c of results(); track c.id; let i = $index) {
            @if (i === 0 || results()[i - 1].group !== c.group) { <div class="result-group">{{ c.group }}</div> }
            <button type="button" role="option" class="result" [id]="'pc-' + i" [class.on]="cursor() === i" [attr.aria-selected]="cursor() === i"
              (click)="exec(c)" (mouseenter)="cursor.set(i)">
              @if (c.code) { <span class="result-code">{{ c.code }}</span> } @else { <inf-icon [name]="c.icon" [size]="16" /> }
              <span class="result-label">{{ c.label }}</span>
              @if (c.hint) { <span class="result-ctx">{{ c.hint }}</span> }
              @if (c.keys) { <kbd class="result-keys">{{ c.keys }}</kbd> }
            </button>
          } @empty {
            <div class="search-empty">Nothing matches “{{ q() }}”. Try a page name, a record number such as SO-001020, or “theme”.</div>
          }
        </div>
        <div class="palette-foot muted"><span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Run</span><span><kbd>Esc</kbd> Close</span></div>
      </div>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandPaletteComponent {
  protected ui = inject(UiStateService);
  private router = inject(Router);
  private data = inject(DataService);
  private wb = inject(WorkbenchService);
  private perms = inject(PermissionsService);
  private input = viewChild<ElementRef<HTMLInputElement>>('input');

  protected q = signal('');
  protected cursor = signal(0);
  private returnFocus: HTMLElement | null = null;
  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });

  private actions = computed<Cmd[]>(() => {
    const seg = this.url().split('?')[0].split('/').filter(Boolean);
    const list: Cmd[] = [];
    const page = seg[0] === 'm' && seg[2] ? findPage(seg[1], seg[2]) : undefined;
    if (page && this.perms.canChange(seg[1], seg[2])) list.push({ id: 'new', group: 'Actions', label: `New ${page.noun}`, hint: page.name, icon: 'plus', keys: 'Alt N', run: () => this.router.navigate(['/m', seg[1], seg[2], 'new']) });
    const dest = destinationFor(['m', ...seg.slice(1)]);
    if (dest) list.push({ id: 'fav', group: 'Actions', label: this.wb.isFavorite(dest.key) ? 'Remove from favorites' : 'Add to favorites', hint: dest.label, icon: 'star', run: () => this.wb.toggleFavorite(dest) });
    list.push(
      { id: 'ai', group: 'Actions', label: 'Ask Infinity AI', icon: 'sparkle', keys: 'Ctrl J', run: () => this.ui.aiOpen.set(true) },
      { id: 'theme', group: 'Actions', label: `Switch to ${this.ui.theme() === 'dark' ? 'light' : 'dark'} theme`, icon: this.ui.theme() === 'dark' ? 'sun' : 'moon', run: () => this.ui.toggleTheme() },
      { id: 'nav', group: 'Actions', label: this.ui.navCollapsed() ? 'Expand navigation' : 'Collapse navigation', icon: 'panel-left', keys: 'Ctrl B', run: () => this.ui.toggleNav() },
      { id: 'wb', group: 'Actions', label: this.ui.workbenchOpen() ? 'Hide personal workbench' : 'Show personal workbench', icon: 'panel-right', keys: 'Ctrl .', run: () => this.ui.workbenchOpen.update((v) => !v) },
      ...GO_SHORTCUTS.map((g) => ({ id: 'go:' + g.code, group: 'Actions' as const, label: `Open ${g.label.toLowerCase()}`, icon: g.icon, keys: g.keys, run: () => this.router.navigate(g.route) })),
    );
    return list;
  });

  protected results = computed<Cmd[]>(() => {
    const q = this.q().trim();
    const acts = this.actions().map((c) => ({ c, s: score(c.label, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).filter((x, _i, all) => x.s >= all[0].s * 0.5).map((x) => x.c);
    const nav = NAV_INDEX.map((e) => ({ e, s: Math.max(score(e.label, q), score(e.keywords, q) * 0.6) })).filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s).filter((x, _i, all) => x.s >= all[0].s * 0.5).slice(0, q ? 8 : 6)
      .map(({ e }) => ({ id: 'nav:' + e.route.join('/'), group: 'Go to' as const, label: e.label, hint: e.context, icon: e.icon, run: () => this.router.navigate(e.route) }));
    const recs = q.length >= 2 ? this.data.search(q, 8).map((h) => ({ id: `rec:${h.moduleId}/${h.pageId}/${h.id}`, group: 'Records' as const, code: h.code, label: h.title, hint: h.pageName, icon: 'arrow-right', run: () => this.router.navigate(['/m', h.moduleId, h.pageId, h.id]) })) : [];
    return [...acts.slice(0, q ? 4 : 7), ...nav, ...recs];
  });

  constructor() {
    effect(() => {
      if (this.ui.paletteOpen()) {
        this.returnFocus = document.activeElement as HTMLElement;
        this.q.set(''); this.cursor.set(0);
      }
    });
    // Focus the moment the input renders so keystrokes typed right after Ctrl+K are kept.
    effect(() => this.input()?.nativeElement.focus());
  }

  close() { this.ui.paletteOpen.set(false); this.returnFocus?.focus?.(); }
  exec(c: Cmd) { this.ui.paletteOpen.set(false); c.run(); }

  onKey(e: KeyboardEvent) {
    const n = this.results().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.cursor.set((this.cursor() + 1) % Math.max(1, n)); this.scroll(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.cursor.set((this.cursor() - 1 + n) % Math.max(1, n)); this.scroll(); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = this.results()[this.cursor()]; if (c) this.exec(c); }
    else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    else if (e.key === 'Tab') e.preventDefault();
  }
  private scroll() { queueMicrotask(() => document.getElementById('pc-' + this.cursor())?.scrollIntoView({ block: 'nearest' })); }
}
