import { Injectable, computed, signal } from '@angular/core';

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
}

const GUEST: AppUser = {
  id: 'guest', username: '', name: 'Guest', firstName: 'Guest', initials: '?', role: 'Not signed in', roleKey: 'admin', legalEntity: 'SIS Gulf Trading LLC (AE01)',
};
