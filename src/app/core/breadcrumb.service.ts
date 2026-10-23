import { Injectable, signal } from '@angular/core';
import { ModuleDef, PageDef } from './models';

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

/**
 * Full trail to a page: Home > Module > Menu > (Sub-menu) > Page.
 * The page link is included when a deeper item (a record) follows.
 */
export function pageTrail(m: ModuleDef, p: PageDef | undefined, linkPage = false): Crumb[] {
  const trail: Crumb[] = [{ label: 'Home', route: ['/'] }, { label: m.name, route: m.workspace ? ['/m', m.id] : undefined }];
  if (!p) return trail;
  if (p.group) trail.push({ label: p.group });
  if (p.subgroup) trail.push({ label: p.subgroup });
  trail.push({ label: p.name, route: linkPage ? ['/m', m.id, p.id] : undefined });
  return trail;
}
