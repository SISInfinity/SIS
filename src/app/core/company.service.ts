import { Injectable, inject, signal } from '@angular/core';
import { ApiError, ApiService } from './api.service';
import { DataService } from './data.service';
import { LEGAL_ENTITIES } from './registry';
import { Row } from './models';
import { CompanyDetail, blankCompany, generateCompany } from './company-data';

export * from './company-data';

/**
 * Company records: the list row lives in the data service like every other entity;
 * the extended details (addresses, tax, bank accounts, branding images ...) live here.
 * With the API configured they are read from and saved to the server; in demo mode they
 * are generated in the browser.
 */
@Injectable({ providedIn: 'root' })
export class CompanyService {
  private data = inject(DataService);
  private api = inject(ApiService);
  private store = new Map<string, CompanyDetail>();
  readonly version = signal(0);

  /** Demo mode only: details generated in the browser. */
  get(id: string, row?: Row): CompanyDetail | undefined {
    if (!this.store.has(id)) {
      const seed = LEGAL_ENTITIES.findIndex((e) => e[0] === id);
      if (seed < 0) return undefined;
      this.store.set(id, generateCompany(seed, row));
    }
    return structuredClone(this.store.get(id)!);
  }

  /** A company's details, from the server when connected. */
  async load(id: string, row?: Row): Promise<CompanyDetail | undefined> {
    if (!this.api.enabled) return this.get(id, row);
    try {
      const d = await this.api.get<CompanyDetail>(`/companies/${encodeURIComponent(id)}`);
      this.remember(d);
      return structuredClone(d);
    } catch (e) {
      if ((e as ApiError).status === 404) return undefined;
      throw e;
    }
  }

  /** Fetches the details of companies that have a logo, so the company list can show them. */
  async preloadLogos() {
    if (!this.api.enabled) return;
    const { rows } = await this.api.get<{ rows: { id: string; hasLogo: boolean }[] }>('/companies');
    await Promise.all(rows.filter((r) => r.hasLogo && !this.store.has(r.id)).map((r) => this.load(r.id).catch(() => undefined)));
  }

  /** A company's saved logo, for lists. Re-reads when any company is saved. */
  logoFor(id: string): string { this.version(); return this.store.get(id)?.branding.logo ?? ''; }

  blank(): CompanyDetail { return blankCompany(); }

  /** Saves a company. Pass `isNew` for a company that doesn't exist yet. Resolves with the saved details. */
  async save(d: CompanyDetail, isNew = false): Promise<CompanyDetail> {
    if (this.api.enabled) {
      const saved = isNew
        ? await this.api.post<CompanyDetail>('/companies', d)
        : await this.api.put<CompanyDetail>(`/companies/${encodeURIComponent(d.id)}`, d);
      this.remember(saved);
      this.data.invalidate('system-administration', 'companies');
      return structuredClone(saved);
    }
    this.remember(d);
    const city = d.addresses.find((a) => a.purpose === 'Legal')?.city ?? d.addresses.find((a) => a.primary)?.city ?? '';
    await this.data.save('system-administration', 'companies', {
      _id: d.id, id: d.id, name: d.name, country: d.country, currency: d.currency, trn: d.trn, city, status: d.status,
    });
    return structuredClone(d);
  }

  async remove(id: string): Promise<void> {
    if (this.api.enabled) {
      await this.api.delete(`/companies/${encodeURIComponent(id)}`);
      this.data.invalidate('system-administration', 'companies');
    } else {
      await this.data.remove('system-administration', 'companies', [id]);
    }
    this.store.delete(id);
    this.version.update((v) => v + 1);
  }

  /** Undo a delete: creates the company again from its last details. */
  restore(d: CompanyDetail): Promise<CompanyDetail> {
    const { _version, ...rest } = d as CompanyDetail & { _version?: number };
    return this.save(rest as CompanyDetail, true);
  }

  private remember(d: CompanyDetail) { this.store.set(d.id, structuredClone(d)); this.version.update((v) => v + 1); }
}
