import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiError, ApiService } from './api.service';
import { DataService } from './data.service';
import { AppUser, SessionService } from './session.service';

/**
 * Sign-in for the front end.
 *
 * With the API configured (environment.apiUrl), sign-in, lockout and roles are handled
 * by the server and the browser keeps only a signed token.
 *
 * In demo mode (no API) the accounts below stand in so the app can be shown without a
 * server. Anything shipped to the browser can be read, so demo accounts are not a
 * security boundary.
 *
 * Passwords are stored only as salted SHA-256 hashes, never in plain text.
 */
interface Account { user: AppUser; salt: string; hash: string; }

const ACCOUNTS: Account[] = [
  {
    user: { id: 'u-admin', username: 'admin', name: 'Admin', firstName: 'Admin', initials: 'AD', role: 'Administrator', roleKey: 'admin', legalEntity: 'SIS Gulf Trading LLC (AE01)' },
    salt: 'sis-inf-admin-7f3a', hash: 'a68be097aed6aeab06f41bc4bfec418d66f31df1a618978f90fec2cda1545945',
  },
  {
    user: { id: 'u-superadmin', username: 'superadmin', name: 'Super Admin', firstName: 'Super Admin', initials: 'SA', role: 'Super Administrator', roleKey: 'superadmin', legalEntity: 'SIS Gulf Trading LLC (AE01)' },
    salt: 'sis-inf-super-c91e', hash: 'c2471b2446422ff2b1b699cb2bbe4c13553eaebe0cb0361bb6c27dd1a50c78a7',
  },
];

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 30;
const SESSION_KEY = 'infinity.session';

export type SignInResult = { ok: true } | { ok: false; reason: 'invalid' | 'locked' | 'error'; retryIn?: number; attemptsLeft?: number; message?: string };

@Injectable({ providedIn: 'root' })
export class AuthService {
  private session = inject(SessionService);
  private api = inject(ApiService);
  private data = inject(DataService);
  private router = inject(Router);
  private failures = 0;
  private lockedUntil = 0;
  /** Seconds left on a lockout, for the sign-in page to show. */
  readonly lockSeconds = signal(0);

  constructor() {
    this.api.onUnauthorized = () => {
      if (!this.session.signedIn()) return;
      this.signOut();
      this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url.split('?')[0] } });
    };
    this.restore();
  }

  async signIn(username: string, password: string, remember: boolean): Promise<SignInResult> {
    if (this.api.enabled) return this.signInRemote(username, password, remember);
    const now = Date.now();
    if (now < this.lockedUntil) return { ok: false, reason: 'locked', retryIn: Math.ceil((this.lockedUntil - now) / 1000) };
    const account = ACCOUNTS.find((a) => a.user.username === username.trim().toLowerCase());
    // Always hash, even for unknown users, so response time doesn't reveal which usernames exist.
    const hash = await sha256Hex(`${account?.salt ?? 'unknown'}:${password}`);
    if (!account || hash !== account.hash) {
      this.failures++;
      if (this.failures >= MAX_ATTEMPTS) {
        this.failures = 0;
        this.lockedUntil = Date.now() + LOCK_SECONDS * 1000;
        this.tickLock();
        return { ok: false, reason: 'locked', retryIn: LOCK_SECONDS };
      }
      return { ok: false, reason: 'invalid', attemptsLeft: MAX_ATTEMPTS - this.failures };
    }
    this.failures = 0;
    this.session.current.set(account.user);
    this.persist(account.user.id, remember);
    return { ok: true };
  }

  private async signInRemote(username: string, password: string, remember: boolean): Promise<SignInResult> {
    try {
      const r = await this.api.post<{ token: string; user: AppUser }>('/auth/login', { username, password, remember });
      this.api.setToken(r.token, remember);
      this.data.clear();
      this.session.current.set(r.user);
      this.persistUser(r.user, remember);
      return { ok: true };
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 423) {
        const retryIn = Number(err.body['retryIn'] ?? 30);
        this.lockedUntil = Date.now() + retryIn * 1000;
        this.tickLock();
        return { ok: false, reason: 'locked', retryIn };
      }
      if (err.status === 401) return { ok: false, reason: 'invalid', attemptsLeft: Number(err.body['attemptsLeft'] ?? 0) || undefined };
      return { ok: false, reason: 'error', message: err.message };
    }
  }

  /** Keeps the user's name and role so a reload shows the app at once while the token is re-checked. */
  private persistUser(user: AppUser, remember: boolean) {
    try {
      const v = JSON.stringify({ id: user.id, user, at: Date.now() });
      (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, v);
      (remember ? sessionStorage : localStorage).removeItem(SESSION_KEY);
    } catch { /* storage unavailable */ }
  }

  signOut() {
    if (this.api.enabled) {
      if (this.api.hasToken) this.api.post('/auth/logout').catch(() => undefined);
      this.api.clearToken();
      this.data.clear();
    }
    this.session.current.set(null);
    try { localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); } catch { /* storage unavailable */ }
  }

  /** Keep the user signed in across reloads: this tab only, or this browser when "Keep me signed in" is ticked. */
  private persist(id: string, remember: boolean) {
    try {
      const v = JSON.stringify({ id, at: Date.now() });
      (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, v);
      (remember ? sessionStorage : localStorage).removeItem(SESSION_KEY);
    } catch { /* storage unavailable: session lasts until reload */ }
  }

  private restore() {
    if (this.api.enabled) { this.restoreRemote(); return; }
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
      const id = raw ? (JSON.parse(raw) as { id: string }).id : null;
      const account = ACCOUNTS.find((a) => a.user.id === id);
      if (account) this.session.current.set(account.user);
    } catch { /* ignore */ }
  }

  private restoreRemote() {
    if (!this.api.hasToken) return;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
      const user = raw ? (JSON.parse(raw) as { user?: AppUser }).user : undefined;
      if (user?.roleKey) this.session.current.set(user);
    } catch { /* ignore */ }
    // Confirm the token is still valid and pick up any change to the user's role.
    this.api.get<{ user: AppUser }>('/auth/me').then((r) => this.session.current.set(r.user)).catch(() => undefined);
  }

  /** True when sign-in goes through the API (passwords can be changed). */
  get usesApi() { return this.api.enabled; }

  /** Changes the signed-in user's password (API mode). Other sessions end. */
  changePassword(currentPassword: string, newPassword: string) {
    return this.api.post('/auth/password', { currentPassword, newPassword });
  }

  private tickLock() {
    const step = () => {
      const left = Math.max(0, Math.ceil((this.lockedUntil - Date.now()) / 1000));
      this.lockSeconds.set(left);
      if (left > 0) setTimeout(step, 250);
    };
    step();
  }
}

/** SHA-256 as hex. Uses Web Crypto when available, with a small fallback for non-secure contexts. */
async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  try {
    if (globalThis.crypto?.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* fall through */ }
  return sha256Fallback(bytes);
}

function sha256Fallback(msg: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = msg.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg); padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, len * 8); view.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map((x) => x.toString(16).padStart(8, '0')).join('');
}
