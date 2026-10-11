import { Injectable, inject } from '@angular/core';
import { MODULE_MAP } from './registry';
import { SessionService } from './session.service';

/**
 * Major changes: settings that affect the whole ERP. Only a Super Admin can create,
 * edit or delete records here. An Admin can open and read them.
 */
const SUPER_ADMIN_MENUS: Record<string, readonly string[]> = {
  'system-administration': ['Company Structures', 'Security and Control', 'System configuration', 'Tax Setup'],
};

/** Plain-language reason shown to people who can view but not change a page. */
export const VIEW_ONLY_REASON = 'Only a Super Admin can change this. You can view it.';

@Injectable({ providedIn: 'root' })
export class PermissionsService {
  private session = inject(SessionService);

  /** Whether the signed-in user may create, edit or delete records on a page. */
  canChange(moduleId: string, pageId: string): boolean {
    if (this.session.isSuperAdmin()) return true;
    return !this.isMajor(moduleId, pageId);
  }

  /** True for pages whose changes affect the whole ERP. */
  isMajor(moduleId: string, pageId: string): boolean {
    const menus = SUPER_ADMIN_MENUS[moduleId];
    if (!menus) return false;
    const page = MODULE_MAP.get(moduleId)?.pages.find((p) => p.id === pageId);
    if (!page) return false;
    return menus.includes(page.group) || !!page.alsoIn?.some((m) => menus.includes(m));
  }
}
