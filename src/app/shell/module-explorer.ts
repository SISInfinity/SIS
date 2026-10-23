import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { ModuleDef, PageDef } from '../core/models';
import { MODULES, MODULE_MAP, menuGroups, menuItems, pageIcon, subMenuKey } from '../core/registry';
import { PermissionsService } from '../core/permissions.service';
import { ToastService } from '../core/toast.service';
import { UiStateService } from '../core/ui-state.service';
import { WorkbenchService, destinationFor } from '../core/workbench.service';
import { IconComponent } from '../shared/icon';

interface MenuGroup { name: string; pages: PageDef[]; }

/**
 * Module Explorer — a single list of the 20 modules.
 * Selecting a module opens its menu in a flyout to the right of the
 * navigation; each menu expands its submenu of pages underneath it.
 */
@Component({
  selector: 'inf-module-explorer',
  imports: [IconComponent, RouterLink, NgTemplateOutlet],
  templateUrl: './module-explorer.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'nav glass-panel',
    '[class.collapsed]': 'ui.navCollapsed() && !ui.isMobile()',
    '[class.mobile-open]': 'ui.mobileNavOpen()',
    '[class.flyout-open]': '!!openId()',
    'role': 'navigation',
    'aria-label': 'Module Explorer',
    '(keydown)': 'onKey($event)',
  },
})
export class ModuleExplorerComponent {
  protected ui = inject(UiStateService);
  private router = inject(Router);
  private wb = inject(WorkbenchService);
  private toast = inject(ToastService);
  protected perms = inject(PermissionsService);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  protected modules = MODULES;
  protected pageIcon = pageIcon;
  /** Module whose flyout menu is open. */
  protected openId = signal<string | null>(null);
  /** Menus (page groups) expanded inside the flyout. */
  protected openMenus = signal<Set<string>>(new Set());
  /** Menu panel width: grows by whole columns when the menus are taller than the panel. */
  protected flyWidth = signal(300);
  /** Position of the open module row, used to draw the tab that joins it to its menu. */
  protected bridge = signal<{ top: number; height: number } | null>(null);

  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  protected activeModule = computed(() => this.url().split('?')[0].split('/')[2] ?? '');
  protected activePage = computed(() => this.url().split('?')[0].split('/')[3] ?? '');
  protected isHome = computed(() => { const u = this.url().split('?')[0]; return u === '/' || u === ''; });
  protected collapsed = computed(() => this.ui.navCollapsed() && !this.ui.isMobile());
  protected openModule = computed<ModuleDef | undefined>(() => MODULE_MAP.get(this.openId() ?? ''));

  /** Every menu and sub-menu key, for Expand all. */
  private allKeys = computed(() => this.menus().flatMap((g) => [g.name, ...menuItems(g.name, g.pages).flatMap((it) => (it.kind === 'sub' ? [it.key] : []))]));
  protected allOpen = computed(() => this.allKeys().length > 0 && this.allKeys().every((k) => this.openMenus().has(k)));
  protected menuItems = menuItems;

  protected menus = computed<MenuGroup[]>(() => {
    const m = this.openModule();
    return m ? menuGroups(m) : [];
  });

  constructor() {
    // Navigating closes the flyout and the mobile drawer.
    effect(() => { this.url(); this.openId.set(null); this.ui.mobileNavOpen.set(false); });
    // Re-align the joining tab when the navigation resizes or collapses.
    effect(() => { this.ui.navCollapsed(); this.ui.width(); if (untracked(this.openId)) setTimeout(() => this.measure(), 340); });
    // Re-flow menu columns whenever the open module, its expanded menus or the window size change.
    effect(() => { this.openId(); this.openMenus(); this.ui.height(); this.ui.width(); setTimeout(() => this.layoutColumns(), 30); });
    // Closing the mobile drawer also closes its flyout.
    effect(() => { if (!this.ui.mobileNavOpen() && this.ui.isMobile()) this.openId.set(null); });
  }

  toggleModule(m: ModuleDef, focusFirst = false) {
    if (this.openId() === m.id) { this.close(); return; }
    this.openId.set(m.id);
    // Expand the menu that holds the current page; otherwise start with every menu closed.
    const current = m.id === this.activeModule() ? m.pages.find((p) => p.id === this.activePage()) : undefined;
    this.openMenus.set(new Set(current ? [current.group, ...(current.subgroup ? [subMenuKey(current.group, current.subgroup)] : [])] : []));
    this.measure();
    if (focusFirst) setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.flyout .fly-item')?.focus());
  }

  /** One control: expands every menu, or collapses them all once everything is open. */
  toggleAll() { this.openMenus.set(this.allOpen() ? new Set() : new Set(this.allKeys())); }

  /**
   * Menus fill the panel top to bottom, then continue in a new column to the right
   * (each menu stays whole). The panel widens to fit the columns in use, up to the
   * space available beside the navigation.
   */
  layoutColumns() {
    const body = this.host.nativeElement.querySelector<HTMLElement>('.fly-body');
    if (!body || this.ui.isMobile()) { this.flyWidth.set(300); return; }
    let right = 0;
    for (const child of Array.from(body.children) as HTMLElement[]) right = Math.max(right, child.offsetLeft + child.offsetWidth);
    const nav = this.host.nativeElement.getBoundingClientRect();
    const available = this.ui.width() - nav.right - 24;
    this.flyWidth.set(Math.max(300, Math.min(right + 10, available)));
  }

  /** Measure the open module row relative to the navigation so the joining tab lines up with it. */
  measure() {
    const id = this.openId();
    const nav = this.host.nativeElement;
    const row = id ? nav.querySelector<HTMLElement>(`[data-module="${id}"]`) : null;
    if (!row) { this.bridge.set(null); return; }
    const a = nav.getBoundingClientRect(); const b = row.getBoundingClientRect();
    this.bridge.set({ top: b.top - a.top, height: b.height });
  }

  isFav(moduleId: string, pageId: string) { return this.wb.favoriteKeys().has(`page:${moduleId}/${pageId}`); }

  /** Star a submenu page; it joins the user's Favorites in the workbench and on the page itself. */
  toggleFav(moduleId: string, pageId: string) {
    const d = destinationFor(['m', moduleId, pageId]);
    if (!d) return;
    const added = this.wb.toggleFavorite(d);
    this.toast.show(added ? `Added ${d.label} to favorites.` : `Removed ${d.label} from favorites.`, added ? 'success' : 'info');
  }

  toggleMenu(name: string) {
    const n = new Set(this.openMenus());
    n.has(name) ? n.delete(name) : n.add(name);
    this.openMenus.set(n);
  }

  close(returnFocus = false) {
    const id = this.openId();
    this.openId.set(null);
    if (returnFocus && id) setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-module="${id}"]`)?.focus());
  }

  /** Arrow keys move through the module list or the flyout; Right opens, Left/Escape closes. */
  onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    const inFlyout = !!target.closest('.flyout');
    if (e.key === 'Escape' && this.openId()) { e.preventDefault(); e.stopPropagation(); this.close(true); return; }
    const scope = inFlyout ? '.flyout .fly-item' : '.nav-list .nav-item';
    if (!target.matches(scope.split(' ').pop()!)) return;
    const items = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>(scope));
    const i = items.indexOf(target);
    const focus = (j: number) => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, j))]?.focus(); };
    switch (e.key) {
      case 'ArrowDown': return focus(i + 1);
      case 'ArrowUp': return focus(i - 1);
      case 'Home': return focus(0);
      case 'End': return focus(items.length - 1);
      case 'ArrowRight': {
        const id = target.dataset['module'];
        if (id && !inFlyout) { e.preventDefault(); const m = MODULE_MAP.get(id)!; if (this.openId() !== id) this.toggleModule(m, true); else this.host.nativeElement.querySelector<HTMLElement>('.flyout .fly-item')?.focus(); }
        const menu = target.dataset['menu'];
        if (menu && !this.openMenus().has(menu)) { e.preventDefault(); this.toggleMenu(menu); }
        return;
      }
      case 'ArrowLeft': {
        if (!inFlyout) return;
        e.preventDefault();
        const menu = target.dataset['menu'];
        if (menu && this.openMenus().has(menu)) { this.toggleMenu(menu); return; }
        const parent = target.dataset['parentMenu'];
        if (parent) { this.host.nativeElement.querySelector<HTMLElement>(`[data-menu="${parent}"]`)?.focus(); return; }
        this.close(true);
      }
    }
  }
}
