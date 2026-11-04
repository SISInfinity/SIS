import { Injectable, computed, effect, signal } from '@angular/core';
import { COMPANY_MAP } from './product-masters';

export type RoleKey = 'admin' | 'superadmin';

export interface AppUser {
  id: string;
  username: string;
  name: string;
  firstName: string;
  initials: string;
  /** Role shown to people, e.g. "Super Administrator". */
  role: string;
  roleKey: RoleKey;
  legalEntity: string;
}

/**
 * Signed-in user. Set by AuthService on sign-in and cleared on sign-out.
 * Personal data (favorites, recent, selected workspaces) is stored per user id,
 * so each user keeps their own set.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  readonly current = signal<AppUser | null>(null);

  /** The signed-in user. Pages behind the sign-in guard can rely on this being set. */
  readonly user = computed<AppUser>(() => this.current() ?? GUEST);
  readonly signedIn = computed(() => !!this.current());
  readonly isSuperAdmin = computed(() => this.current()?.roleKey === 'superadmin');

  /** Prefix for any preference that belongs to the user rather than the device. */
  readonly scope = computed(() => `user.${this.user().id}`);

  /** Company the user is working in (shown in the header). Starts at the user's legal entity; remembered per user. */
  private readonly chosen = signal('');
  readonly companyCode = computed(() => {
    const c = this.chosen();
    if (c && COMPANY_MAP.has(c)) return c;
    const m = /\(([A-Z0-9]{2,5})\)/.exec(this.user().legalEntity);
    return m && COMPANY_MAP.has(m[1]) ? m[1] : 'AE01';
  });
  readonly companyName = computed(() => COMPANY_MAP.get(this.companyCode())?.name ?? '');

  constructor() {
    effect(() => {
      const key = `${this.scope()}.company`;
      let v = '';
      try { v = localStorage.getItem(key) ?? ''; } catch { /* storage unavailable */ }
      this.chosen.set(v);
    });
  }

  setCompany(code: string) {
    if (!COMPANY_MAP.has(code) || code === this.companyCode()) return;
    this.chosen.set(code);
    try { localStorage.setItem(`${this.scope()}.company`, code); } catch { /* storage unavailable */ }
  }
}

const GUEST: AppUser = {
  id: 'guest', username: '', name: 'Guest', firstName: 'Guest', initials: '?', role: 'Not signed in', roleKey: 'admin', legalEntity: 'SIS Gulf Trading LLC (AE01)',
};
