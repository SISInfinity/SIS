import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { COMPANIES } from '../core/product-masters';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { BreadcrumbService } from '../core/breadcrumb.service';
import { NotificationsService } from '../core/notifications.service';
import { SessionService } from '../core/session.service';
import { ToastService } from '../core/toast.service';
import { UiStateService } from '../core/ui-state.service';
import { IconComponent } from '../shared/icon';
import { LogoComponent } from './logo';

@Component({
  selector: 'inf-command-bar',
  imports: [IconComponent, LogoComponent, RouterLink],
  templateUrl: './command-bar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'topbar glass-bar' },
})
export class CommandBarComponent {
  protected ui = inject(UiStateService);
  protected notes = inject(NotificationsService);
  protected session = inject(SessionService);
  protected companies = COMPANIES;
  protected trail = inject(BreadcrumbService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  protected mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  toggleNotifications() { const v = !this.ui.notificationsOpen(); this.ui.closeOverlays(); this.ui.notificationsOpen.set(v); }
  toggleProfile() { const v = !this.ui.profileOpen(); this.ui.closeOverlays(); this.ui.profileOpen.set(v); }

  openNotification(id: number, route: string[], query?: Record<string, string>) {
    this.notes.markRead(id);
    this.ui.notificationsOpen.set(false);
    this.router.navigate(route, { queryParams: query });
  }

  signOut() {
    this.ui.profileOpen.set(false);
    this.ui.aiOpen.set(false);
    this.auth.signOut();
    this.router.navigate(['/login']);
  }

  profileAction(label: string) {
    this.ui.profileOpen.set(false);
    this.toast.show(`${label} is managed by your administrator in this environment.`, 'info');
  }

  pickCompany(code: string) {
    this.session.setCompany(code);
    this.ui.profileOpen.set(false);
    this.toast.show(`Working in ${code} · ${this.session.companyName()}.`);
  }
}
