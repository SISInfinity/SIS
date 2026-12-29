import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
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

  /* ---------------- change password ---------------- */
  protected canChangePassword = this.auth.usesApi;
  protected pwOpen = signal(false);
  protected pwCurrent = signal('');
  protected pwNew = signal('');
  protected pwRepeat = signal('');
  protected pwError = signal('');
  protected pwBusy = signal(false);
  private pwDlg = viewChild<ElementRef<HTMLDialogElement>>('pwDlg');
  openPassword() {
    this.ui.profileOpen.set(false);
    this.pwCurrent.set(''); this.pwNew.set(''); this.pwRepeat.set(''); this.pwError.set('');
    this.pwOpen.set(true);
    const d = this.pwDlg()?.nativeElement;
    if (d && !d.open) d.showModal();
    setTimeout(() => (d?.querySelector('input') as HTMLInputElement | null)?.focus());
  }
  closePassword() { if (this.pwBusy()) return; this.pwDlg()?.nativeElement.close(); this.pwOpen.set(false); }
  async savePassword() {
    const cur = this.pwCurrent(), next = this.pwNew();
    if (!cur || !next) { this.pwError.set('Fill in all three fields.'); return; }
    if (next.length < 8) { this.pwError.set('Use at least 8 characters for the new password.'); return; }
    if (next !== this.pwRepeat()) { this.pwError.set("The new passwords don't match."); return; }
    this.pwBusy.set(true); this.pwError.set('');
    try {
      await this.auth.changePassword(cur, next);
      this.pwBusy.set(false); this.pwDlg()?.nativeElement.close(); this.pwOpen.set(false);
      this.toast.show('Password changed.');
    } catch (e) {
      this.pwBusy.set(false);
      this.pwError.set(e instanceof Error ? e.message : "Couldn't change the password.");
    }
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
