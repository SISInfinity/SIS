import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Destination } from './models';
import { MODULES, MODULE_MAP } from './registry';
import { readPref, writePref } from './storage';
import { ApiService } from './api.service';
import { SessionService } from './session.service';

/** Build a destination descriptor from route segments. */
export function destinationFor(segments: string[], recordTitle?: string): Destination | null {
  if (segments[0] !== 'm' || !segments[1]) return null;
  const mod = MODULE_MAP.get(segments[1]);
  if (!mod) return null;
  const [, , pageId, recordId] = segments;
  if (!pageId) {
    if (!mod.workspace) return null;
    return { key: `ws:${mod.id}`, label: mod.workspace.name, context: mod.name, route: ['/m', mod.id], icon: mod.icon };
  }
  const page = mod.pages.find((p) => p.id === pageId);
  if (!page) return null;
  if (recordId && recordId !== 'new') {
    return { key: `rec:${mod.id}/${page.id}/${recordId}`, label: recordTitle || recordId, context: `${page.name} ${recordId}`, route: ['/m', mod.id, page.id, recordId], icon: mod.icon };
  }
  if (recordId === 'new') return null;
  return { key: `page:${mod.id}/${page.id}`, label: page.name, context: mod.name, route: ['/m', mod.id, page.id], icon: mod.icon };
}

const DEFAULT_FAVORITES = (): Destination[] => [
  destinationFor(['m', 'accounts-payable', 'vendor-invoices'])!,
  destinationFor(['m', 'sales-and-distribution', 'sales-orders'])!,
  destinationFor(['m', 'general-ledger', 'journals'])!,
];
const DEFAULT_WORKSPACES = ['general-ledger', 'cash-and-bank', 'sales-and-distribution', 'warehouse-management'];

/**
 * Personal Workbench: favorites, recently visited destinations and selected workspaces.
 * Everything here belongs to the signed-in user and is stored under their user id,
 * so a favorite marked anywhere (menu, page header, command palette) is the same
 * favorite everywhere for that user, and another user keeps their own list.
 * With the API configured the lists are also saved to the server, so they follow the user
 * to other devices; the browser keeps a copy for a fast start.
 */
@Injectable({ providedIn: 'root' })
export class WorkbenchService {
  private session = inject(SessionService);
  private api = inject(ApiService);
  /** Server copy is being read; changes made meanwhile aren't sent back. */
  private syncing = false;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private key = (name: string) => `${this.session.scope()}.${name}`;

  readonly favorites = signal<Destination[]>([]);
  readonly recent = signal<Destination[]>([]);
  readonly pinnedWorkspaces = signal<string[]>([]);
  /** Keys of favorited destinations, for quick star lookups. */
  readonly favoriteKeys = computed(() => new Set(this.favorites().map((f) => f.key)));

  /** Workspaces are module dashboards; modules without one are never listed. */
  readonly workspaces = computed<Destination[]>(() =>
    this.pinnedWorkspaces()
      .map((id) => MODULE_MAP.get(id))
      .filter((m) => !!m?.workspace)
      .map((m) => destinationFor(['m', m!.id])!),
  );
  readonly availableWorkspaces = computed(() => MODULES.filter((m) => m.workspace && !this.pinnedWorkspaces().includes(m.id)));

  constructor() {
    this.load();
    // Load this user's lists whenever the signed-in user changes.
    effect(() => { this.session.scope(); untracked(() => this.load()); });
    effect(() => { const v = this.favorites(); untracked(() => this.persist('favorites', v)); });
    effect(() => { const v = this.recent(); untracked(() => this.persist('recent', v)); });
    effect(() => { const v = this.pinnedWorkspaces(); untracked(() => this.persist('workspaces', v)); });
  }

  private load() {
    this.favorites.set(readPref(this.key('favorites'), DEFAULT_FAVORITES()));
    this.recent.set(readPref(this.key('recent'), []));
    this.pinnedWorkspaces.set(readPref(this.key('workspaces'), DEFAULT_WORKSPACES));
    if (this.api.enabled && this.session.signedIn()) {
      const user = this.session.user().id;
      this.syncing = true;
      this.api.get<Record<string, unknown>>('/me/preferences').then((p) => {
        if (this.session.user().id !== user) return;
        if (Array.isArray(p['favorites'])) this.favorites.set(p['favorites'] as Destination[]);
        if (Array.isArray(p['recent'])) this.recent.set(p['recent'] as Destination[]);
        if (Array.isArray(p['workspaces'])) this.pinnedWorkspaces.set(p['workspaces'] as string[]);
      }).catch(() => undefined).finally(() => { setTimeout(() => (this.syncing = false)); });
    }
  }

  /** Saves a list in the browser and, when connected, on the server (batched to one request per list). */
  private persist(name: string, value: unknown) {
    writePref(this.key(name), value);
    if (!this.api.enabled || !this.session.signedIn() || this.syncing) return;
    clearTimeout(this.timers.get(name));
    this.timers.set(name, setTimeout(() => this.api.put(`/me/preferences/${name}`, { value }).catch(() => undefined), 600));
  }

  isFavorite(key: string) { return this.favoriteKeys().has(key); }

  /** Adds or removes a favorite; returns true when it is now a favorite. */
  toggleFavorite(d: Destination): boolean {
    const adding = !this.isFavorite(d.key);
    this.favorites.update((list) => (adding ? [d, ...list].slice(0, 50) : list.filter((f) => f.key !== d.key)));
    return adding;
  }

  removeFavorite(key: string) { this.favorites.update((l) => l.filter((f) => f.key !== key)); }

  visit(d: Destination) {
    this.recent.update((list) => [d, ...list.filter((r) => r.key !== d.key)].slice(0, 12));
  }

  clearRecent() { this.recent.set([]); }

  isPinned(moduleId: string) { return this.pinnedWorkspaces().includes(moduleId); }

  togglePin(moduleId: string) {
    if (!MODULE_MAP.get(moduleId)?.workspace) return;
    this.pinnedWorkspaces.update((l) => (l.includes(moduleId) ? l.filter((x) => x !== moduleId) : [...l, moduleId]));
  }
}
