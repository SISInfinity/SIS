import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { readPref, writePref } from './storage';

export type ThemeMode = 'light' | 'dark';

/** Shell-level UI state: theme, panes, overlays. */
@Injectable({ providedIn: 'root' })
export class UiStateService {
  private doc = inject(DOCUMENT);

  readonly theme = signal<ThemeMode>(readPref<ThemeMode | null>('theme', null) ?? this.systemTheme());
  readonly navCollapsed = signal<boolean>(readPref('navCollapsed', false));
  readonly workbenchOpen = signal<boolean>(readPref('workbenchOpen', true));
  readonly mobileNavOpen = signal(false);
  readonly paletteOpen = signal(false);
  readonly aiOpen = signal(false);
  readonly notificationsOpen = signal(false);
  readonly profileOpen = signal(false);

  /** Viewport width, tracked so panes can adapt to available space. */
  readonly width = signal(typeof window !== 'undefined' ? window.innerWidth : 1440);
  readonly height = signal(typeof window !== 'undefined' ? window.innerHeight : 900);
  readonly isMobile = computed(() => this.width() < 900);
  /** Below this width the workbench overlays the canvas instead of docking. */
  readonly workbenchOverlay = computed(() => this.width() < 1280);

  constructor() {
    effect(() => {
      const t = this.theme();
      const root = this.doc.documentElement;
      root.setAttribute('data-theme', t);
      root.style.colorScheme = t;
      writePref('theme', t);
    });
    effect(() => writePref('navCollapsed', this.navCollapsed()));
    effect(() => writePref('workbenchOpen', this.workbenchOpen()));
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => { this.width.set(window.innerWidth); this.height.set(window.innerHeight); }, { passive: true });
      // Start with the workbench closed when there is no room to dock it.
      if (window.innerWidth < 1280) this.workbenchOpen.set(false);
    }
  }

  toggleTheme() { this.theme.update((t) => (t === 'dark' ? 'light' : 'dark')); }

  toggleNav() {
    if (this.isMobile()) this.mobileNavOpen.update((v) => !v);
    else this.navCollapsed.update((v) => !v);
  }

  closeOverlays() {
    this.notificationsOpen.set(false);
    this.profileOpen.set(false);
  }

  private systemTheme(): ThemeMode {
    try {
      return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  }
}
