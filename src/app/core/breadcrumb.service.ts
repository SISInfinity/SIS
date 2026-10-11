import { Injectable, signal } from '@angular/core';

export interface Crumb { label: string; route?: string[]; }

/**
 * Where the user is. Pages publish their trail here; the command bar shows it
 * in place of a search box, so location is always visible at the top of the screen.
 */
@Injectable({ providedIn: 'root' })
export class BreadcrumbService {
  readonly crumbs = signal<Crumb[]>([{ label: 'Home' }]);
  set(c: Crumb[]) { this.crumbs.set(c.length ? c : [{ label: 'Home' }]); }
}
