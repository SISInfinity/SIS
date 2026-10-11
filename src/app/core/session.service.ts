import { Injectable, computed, signal } from '@angular/core';

export interface AppUser {
  id: string;
  name: string;
  firstName: string;
  initials: string;
  role: string;
  legalEntity: string;
}

/**
 * Signed-in user. Personal data (favorites, recent, selected workspaces) is
 * stored per user id, so each user keeps their own set. Replace `user` with
 * the identity returned by your sign-in service; storage keys follow it.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  readonly user = signal<AppUser>({
    id: 'u-ahaddad',
    name: 'Amira Haddad',
    firstName: 'Amira',
    initials: 'AH',
    role: 'Finance controller',
    legalEntity: 'SIS Gulf Trading LLC (AE01)',
  });

  /** Prefix for any preference that belongs to the user rather than the device. */
  readonly scope = computed(() => `user.${this.user().id}`);
}
