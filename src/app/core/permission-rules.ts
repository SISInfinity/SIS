import { MODULE_MAP } from './registry';

/**
 * Major changes: settings that affect the whole ERP. Only a Super Admin can create,
 * edit or delete records here; an Admin can open and read them.
 * Shared by the app (to hide actions) and the API (to enforce them).
 */
export const SUPER_ADMIN_MENUS: Record<string, readonly string[]> = {
  'system-administration': ['Company Structures', 'Security and Control', 'System configuration', 'Tax Setup'],
};

/** True for pages whose changes affect the whole ERP. */
export function isMajorPage(moduleId: string, pageId: string): boolean {
  const menus = SUPER_ADMIN_MENUS[moduleId];
  if (!menus) return false;
  const page = MODULE_MAP.get(moduleId)?.pages.find((p) => p.id === pageId);
  if (!page) return false;
  return menus.includes(page.group) || !!page.alsoIn?.some((m) => menus.includes(m));
}

export type RoleKey = 'admin' | 'superadmin';

export function canChangePage(role: RoleKey, moduleId: string, pageId: string): boolean {
  return role === 'superadmin' || !isMajorPage(moduleId, pageId);
}
