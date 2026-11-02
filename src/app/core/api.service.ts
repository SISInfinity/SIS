import { Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';

/** An error from the API, with the message it sent (safe to show) and any per-field problems. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
  get fields(): Record<string, string> { return (this.body['fields'] as Record<string, string>) ?? {}; }
}

const TOKEN_KEY = 'infinity.token';

/**
 * Talks to the SIS Infinity API. When `environment.apiUrl` is empty the app runs in demo mode
 * with data generated in the browser, and nothing here is used.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  readonly base = environment.apiUrl.replace(/\/$/, '');
  readonly enabled = !!this.base;
  private token = signal<string>(this.readToken());
  /** Called when the API says the session has ended (set by AuthService). */
  onUnauthorized: () => void = () => undefined;

  get hasToken() { return !!this.token(); }

  setToken(token: string, remember: boolean) {
    this.token.set(token);
    try {
      (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
      (remember ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
    } catch { /* storage unavailable: the session lasts until reload */ }
  }

  clearToken() {
    this.token.set('');
    try { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  }

  get<T>(path: string) { return this.request<T>('GET', path); }
  post<T>(path: string, body?: unknown) { return this.request<T>('POST', path, body); }
  put<T>(path: string, body?: unknown) { return this.request<T>('PUT', path, body); }
  delete<T>(path: string) { return this.request<T>('DELETE', path); }

  /** Sends a file as the request body (images, attachments). */
  async upload<T>(method: 'PUT' | 'POST', path: string, file: Blob, headers: Record<string, string> = {}): Promise<T> {
    return this.request<T>(method, path, file, { 'Content-Type': file.type || 'application/octet-stream', ...headers });
  }

  /** Downloads a file (with the sign-in token) as a blob. */
  async blob(path: string): Promise<Blob> {
    const res = await fetch(this.base + path, { headers: this.token() ? { Authorization: `Bearer ${this.token()}` } : {} }).catch(() => null);
    if (!res) throw new ApiError(0, "Can't reach the SIS Infinity server. Check your connection and try again.");
    if (!res.ok) {
      let msg = `The server returned an error (${res.status}).`;
      try { msg = String((await res.json())?.error ?? msg); } catch { /* not JSON */ }
      if (res.status === 401) this.onUnauthorized();
      throw new ApiError(res.status, msg);
    }
    return res.blob();
  }

  async request<T>(method: string, path: string, body?: unknown, rawHeaders?: Record<string, string>): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.base + path, {
        method,
        headers: { Accept: 'application/json', ...(rawHeaders ?? (body !== undefined ? { 'Content-Type': 'application/json' } : {})), ...(this.token() ? { Authorization: `Bearer ${this.token()}` } : {}) },
        body: rawHeaders ? (body as Blob) : body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, "Can't reach the SIS Infinity server. Check your connection and try again.");
    }
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const b = (data ?? {}) as Record<string, unknown>;
      if (res.status === 401 && !path.startsWith('/auth/login')) this.onUnauthorized();
      throw new ApiError(res.status, String(b['error'] ?? `The server returned an error (${res.status}).`), b);
    }
    return data as T;
  }

  private readToken(): string {
    try { return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
  }
}
