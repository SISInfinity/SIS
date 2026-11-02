import { Injectable, inject } from '@angular/core';
import { isMajorPage } from './permission-rules';
import { SessionService } from './session.service';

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
  isMajor(moduleId: string, pageId: string): boolean { return isMajorPage(moduleId, pageId); }
}
