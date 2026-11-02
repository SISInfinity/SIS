import { ChangeDetectionStrategy, Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { UiStateService } from '../core/ui-state.service';
import { IconComponent } from '../shared/icon';
import { SIS_MARK } from '../shell/logo';

@Component({
  selector: 'inf-login',
  imports: [IconComponent],
  template: `
    <div class="login">
      <section class="login-brand" aria-hidden="true">
        <div class="login-brand-inner">
          <img class="login-mark" [src]="mark" alt="" />
          <p class="login-wordmark"><span>SIS</span> Infinity</p>
        </div>
        <div class="login-glow"></div>
      </section>

      <main class="login-panel">
        <form class="login-card" (submit)="$event.preventDefault(); submit()" novalidate aria-labelledby="login-title">
          <img class="login-card-mark" [src]="mark" alt="" />
          <h1 id="login-title">Sign in</h1>
          <p class="login-sub">Use your SIS Infinity account.</p>

          @if (error()) {
            <div class="login-error" role="alert"><inf-icon name="alert" [size]="16" /><span>{{ error() }}</span></div>
          }

          <div class="login-field" [class.invalid]="touched() && !username().trim()">
            <label for="login-user">Username</label>
            <div class="login-input">
              <inf-icon name="user" [size]="16" />
              <input #userInput id="login-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false"
                [value]="username()" (input)="username.set($any($event.target).value); error.set('')" [disabled]="busy() || locked()" required />
            </div>
            @if (touched() && !username().trim()) { <span class="field-error">Enter your username.</span> }
          </div>

          <div class="login-field" [class.invalid]="touched() && !password()">
            <label for="login-pass">Password</label>
            <div class="login-input">
              <inf-icon name="lock" [size]="16" />
              <input id="login-pass" [type]="show() ? 'text' : 'password'" autocomplete="current-password"
                [value]="password()" (input)="password.set($any($event.target).value); error.set('')" (keyup)="onKey($event)"
                [disabled]="busy() || locked()" required />
              <button type="button" class="login-eye" (click)="show.set(!show())" [attr.aria-label]="show() ? 'Hide password' : 'Show password'" [attr.aria-pressed]="show()">
                <inf-icon [name]="show() ? 'eye-off' : 'eye'" [size]="16" />
              </button>
            </div>
            @if (touched() && !password()) { <span class="field-error">Enter your password.</span> }
            @else if (caps()) { <span class="login-caps">Caps Lock is on.</span> }
          </div>

          <label class="login-remember">
            <input type="checkbox" [checked]="remember()" (change)="remember.set($any($event.target).checked)" />
            Keep me signed in on this device
          </label>

          <button type="submit" class="btn btn-primary login-submit" [disabled]="busy() || locked()">
            @if (busy()) { <span class="login-spinner" aria-hidden="true"></span> Signing in… }
            @else if (locked()) { Try again in {{ auth.lockSeconds() }}s }
            @else { Sign in }
          </button>

          <p class="login-help">Forgot your password? Ask your system administrator to reset it.</p>
        </form>
        <button type="button" class="login-theme icon-btn" (click)="ui.toggleTheme()" [attr.aria-label]="ui.theme() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'">
          <inf-icon [name]="ui.theme() === 'dark' ? 'sun' : 'moon'" />
        </button>
      </main>
    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  /** Where to go after signing in (set by the sign-in guard). */
  readonly returnUrl = input<string | undefined>();

  protected auth = inject(AuthService);
  protected ui = inject(UiStateService);
  private router = inject(Router);
  private userInput = viewChild<ElementRef<HTMLInputElement>>('userInput');

  protected mark = SIS_MARK;
  protected username = signal('');
  protected password = signal('');
  protected remember = signal(false);
  protected show = signal(false);
  protected caps = signal(false);
  protected busy = signal(false);
  protected touched = signal(false);
  protected error = signal('');
  protected locked = () => this.auth.lockSeconds() > 0;

  constructor() { setTimeout(() => this.userInput()?.nativeElement.focus()); }

  onKey(e: KeyboardEvent) { this.caps.set(!!e.getModifierState && e.getModifierState('CapsLock')); }

  async submit() {
    this.touched.set(true);
    if (!this.username().trim() || !this.password()) return;
    this.busy.set(true);
    const res = await this.auth.signIn(this.username(), this.password(), this.remember());
    this.busy.set(false);
    if (res.ok) {
      const target = this.returnUrl() && this.returnUrl()!.startsWith('/') && !this.returnUrl()!.startsWith('/login') ? this.returnUrl()! : '/';
      this.router.navigateByUrl(target);
      return;
    }
    this.password.set('');
    if (res.reason === 'locked') this.error.set(`Too many failed attempts. Try again in ${res.retryIn} seconds.`);
    else if (res.reason === 'error') this.error.set(res.message ?? 'Sign-in failed. Try again.');
    else this.error.set(`The username or password is incorrect.${res.attemptsLeft && res.attemptsLeft <= 2 ? ` ${res.attemptsLeft} attempt${res.attemptsLeft === 1 ? '' : 's'} left before a short lockout.` : ''}`);
    setTimeout(() => document.getElementById('login-pass')?.focus());
  }
}
