import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SessionService } from './session.service';
import { ToastService } from './toast.service';

/**
 * Pinned header and header items, remembered per user.
 *  - header: the command bar stays on top while scrolling;
 *  - items: in a list, the filter bar and column titles stay in view (the table scrolls inside itself);
 *    in a record, its summary (name, status, key values) stays under the command bar.
 * List and record views keep separate settings. Released Products keeps its own set; every other
 * master and transaction page shares one.
 */
export interface Pins { list: boolean; record: boolean; listItems: boolean; recordItems: boolean }
export type PinSet = 'rp' | 'pages';
const DEFAULTS: Pins = { list: true, record: true, listItems: true, recordItems: false };

@Injectable({ providedIn: 'root' })
export class PinService {
  private session = inject(SessionService);
  private toast = inject(ToastService);
  private sets = signal<Record<PinSet, Pins>>({ rp: { ...DEFAULTS }, pages: { ...DEFAULTS } });

  constructor() {
    effect(() => {
      const scope = this.session.scope();
      const read = (set: PinSet): Pins => {
        try {
          const v = JSON.parse(localStorage.getItem(this.key(scope, set)) ?? 'null');
          if (v && typeof v === 'object') return { ...DEFAULTS, ...Object.fromEntries(Object.entries(v).filter(([k, x]) => k in DEFAULTS && typeof x === 'boolean')) };
        } catch { /* storage unavailable */ }
        return { ...DEFAULTS };
      };
      this.sets.set({ rp: read('rp'), pages: read('pages') });
    });
  }

  private key(scope: string, set: PinSet) { return set === 'rp' ? `${scope}.rp.pinned` : `${scope}.pages.pinned`; }

  /** Signals for one page: whether its header and its header items are pinned in the current view. */
  for(set: PinSet, isList: () => boolean) {
    return {
      header: computed(() => this.sets()[set][isList() ? 'list' : 'record']),
      items: computed(() => this.sets()[set][isList() ? 'listItems' : 'recordItems']),
    };
  }

  toggleHeader(set: PinSet, list: boolean) {
    this.flip(set, list ? 'list' : 'record', ['Header pinned. It stays on top while you scroll.', 'Header unpinned. It scrolls with the page.']);
  }
  /** Released Products: its tabs are always frozen; this pins the options under the open tab (the ribbon). */
  toggleRibbon(set: PinSet, list: boolean) {
    this.flip(set, list ? 'list' : 'record', ['Options pinned. They stay open while you scroll.', 'Options unpinned. They hide while you scroll; the tabs stay.']);
  }
  toggleItems(set: PinSet, list: boolean, noun = 'record') {
    if (list) this.flip(set, 'listItems', ['Filter bar and column titles pinned.', 'Filter bar and column titles unpinned. They scroll with the list.']);
    else this.flip(set, 'recordItems', [`${noun[0].toUpperCase() + noun.slice(1)} details pinned under the header.`, `${noun[0].toUpperCase() + noun.slice(1)} details unpinned. They scroll with the page.`]);
  }

  private flip(set: PinSet, k: keyof Pins, msg: [string, string]) {
    const next = { ...this.sets()[set], [k]: !this.sets()[set][k] };
    this.sets.update((s) => ({ ...s, [set]: next }));
    try { localStorage.setItem(this.key(this.session.scope(), set), JSON.stringify(next)); } catch { /* storage unavailable */ }
    this.toast.show(next[k] ? msg[0] : msg[1]);
  }
}

/** Keeps `out` set to the height of an element (the command bar), so pinned items sit right under it. */
export function trackHeight(el: () => HTMLElement | undefined, out: (h: number) => void, onDestroy: (fn: () => void) => void) {
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((e) => out(Math.round(e[0].target.getBoundingClientRect().height))) : null;
  effect(() => { const e = el(); ro?.disconnect(); if (e) ro?.observe(e); });
  onDestroy(() => ro?.disconnect());
}
