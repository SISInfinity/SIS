import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { PermissionsService } from './core/permissions.service';
import { SessionService } from './core/session.service';
import { UiStateService } from './core/ui-state.service';
import { WorkbenchService, destinationFor } from './core/workbench.service';
import { findPage } from './core/registry';
import { GO_SHORTCUTS } from './core/shortcuts';
import { AiPanelComponent } from './shell/ai-panel';
import { CommandBarComponent } from './shell/command-bar';
import { CommandPaletteComponent } from './shell/command-palette';
import { ModuleExplorerComponent } from './shell/module-explorer';
import { ToastsComponent } from './shell/toasts';
import { WorkbenchComponent } from './shell/workbench';

/**
 * Application shell — three regions under a command bar:
 * Module Explorer (left) · Business Canvas (centre) · Personal Workbench (right).
 */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, CommandBarComponent, ModuleExplorerComponent, WorkbenchComponent, CommandPaletteComponent, AiPanelComponent, ToastsComponent],
  template: `
    @if (bare()) {
      <router-outlet />
    } @else {
    <a class="skip-link" href="#canvas" (click)="$event.preventDefault(); focusCanvas()">Skip to content</a>
    <div class="ambient" aria-hidden="true"></div>
    <div class="shell" [class.nav-collapsed]="ui.navCollapsed()" [class.wb-docked]="ui.workbenchOpen() && !ui.workbenchOverlay()" [class.ai-docked]="ui.aiOpen()">
      <inf-command-bar />
      <inf-module-explorer />
      @if (ui.mobileNavOpen()) { <div class="drawer-scrim" (click)="ui.mobileNavOpen.set(false)"></div> }
      <main class="canvas" id="canvas" tabindex="-1">
        <router-outlet />
      </main>
      <inf-workbench />
      @if (ui.workbenchOpen() && ui.workbenchOverlay()) { <div class="drawer-scrim wb-scrim" (click)="ui.workbenchOpen.set(false)"></div> }
      <!-- Inside the shell so menus opened from the top bar can sit above it. -->
      <inf-ai-panel />
    </div>
    <inf-command-palette />
    }
    <inf-toasts />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
})
export class App {
  protected ui = inject(UiStateService);
  private wb = inject(WorkbenchService);
  private router = inject(Router);
  private session = inject(SessionService);
  private perms = inject(PermissionsService);
  private url = signal(this.router.url);
  /** The sign-in page renders on its own, without the application shell. */
  protected bare = computed(() => !this.session.signedIn() || this.url().split('?')[0] === '/login');

  constructor() {
    // Record page and workspace visits (records register themselves with their title).
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      this.url.set(e.urlAfterRedirects);
      if (this.bare()) return;
      const seg = e.urlAfterRedirects.split('?')[0].split('/').filter(Boolean);
      if (seg.length <= 3) { const d = destinationFor(seg); if (d) this.wb.visit(d); }
      document.getElementById('canvas')?.scrollTo({ top: 0 });
    });
  }

  focusCanvas() { document.getElementById('canvas')?.focus(); }

  onKey(e: KeyboardEvent) {
    if (this.bare()) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const typing = (e.target as HTMLElement)?.matches?.('input, textarea, select, [contenteditable="true"]');
    if (mod && k === 'k') { e.preventDefault(); this.ui.paletteOpen.update((v) => !v); return; }
    if (mod && k === 'j') { e.preventDefault(); this.ui.aiOpen.update((v) => !v); return; }
    if (mod && k === 'b') { e.preventDefault(); this.ui.toggleNav(); return; }
    if (mod && k === '.') { e.preventDefault(); this.ui.workbenchOpen.update((v) => !v); return; }
    // Alt+O / Alt+S / Alt+P open a page. The physical key is used so it also works where Alt types a symbol (macOS).
    const go = e.altKey && !mod && !e.shiftKey ? GO_SHORTCUTS.find((g) => g.code === e.code) : undefined;
    if (go) {
      e.preventDefault();
      if (!findPage(go.route[1], go.route[2])) return;
      this.ui.closeOverlays();
      this.router.navigate(go.route);
      return;
    }
    if (e.altKey && k === 'n') {
      const seg = this.router.url.split('?')[0].split('/').filter(Boolean);
      if (seg[0] === 'm' && seg[2] && findPage(seg[1], seg[2]) && this.perms.canChange(seg[1], seg[2])) { e.preventDefault(); this.router.navigate(['/m', seg[1], seg[2], 'new']); }
      return;
    }
    if (e.key === 'Escape') {
      if (this.ui.mobileNavOpen()) this.ui.mobileNavOpen.set(false);
      this.ui.closeOverlays();
      return;
    }
    if (!typing && e.key === '/') { e.preventDefault(); this.ui.paletteOpen.set(true); }
  }
}
