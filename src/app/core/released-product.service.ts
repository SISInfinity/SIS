import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { DataService } from './data.service';
import { Row } from './models';
import {
  type DocRow, type ReleasedProduct, DOC_MAX_BYTES, DOC_TYPES_ALLOWED, IMAGE_MAX_BYTES, ITEM_CATEGORY_FOR, applyCategoryDefaults, blankProduct, blankSite, formatNumber, SITE_KEYS, COMPANY_KEYS,
} from './product-data';
import {
  type ProductRef, type TransitionInput, applySchedule, applyTransition, cancelSchedule, listRow, normalize, productProblems, refOf, transitionError,
} from './product-rules';
import { sampleProducts } from './product-samples';
import { TODAY } from './registry';
import { SessionService } from './session.service';

const MOD = 'product-management';
const PAGE = 'released-products';

/** One line of the Released Products list. */
export interface ReleasedSummary {
  code: string; name: string; itemCategory: string; type: string; baseUom: string; status: string; completeness: number;
  scheduledStatus: string | null; price: number | null; currency: string; hasImage: boolean; imageVersion: number;
}
/** A file chosen in the form, uploaded when the product is saved. */
export interface PendingDoc { id: string; file: File; docType: string }

/** Raised for problems the page shows next to fields. */
export class ProductError extends Error {
  constructor(message: string, public fields: Record<string, string> = {}, public status = 400) { super(message); }
}

/**
 * Released products: through /api/released-products when connected, otherwise kept in the browser
 * (demo mode) with the same rules the API applies.
 */
@Injectable({ providedIn: 'root' })
export class ReleasedProductService {
  private api = inject(ApiService);
  private data = inject(DataService);
  private session = inject(SessionService);
  /** Demo store: one record per product and company. */
  private store = new Map<string, ReleasedProduct>();
  private images = new Map<string, string>();
  /** Bumps whenever a product changes, so lists refresh. */
  readonly version = signal(0);
  /** The company the Released Products page is showing; kept here so it survives moving between list and record URLs. */
  readonly company = signal('');

  private get demo() { return !this.api.enabled; }
  private key(company: string, code: string) { return `${company}|${code}`; }
  private seed() {
    if (this.store.size) return;
    for (const d of sampleProducts(TODAY)) this.store.set(this.key(d.company, d.productCode), d);
  }
  private user() { const u = this.session.user(); return { id: u.id, name: u.name, role: u.roleKey }; }

  async list(company: string): Promise<ReleasedSummary[]> {
    if (!this.demo) return (await this.api.get<{ rows: ReleasedSummary[] }>(`/released-products?company=${encodeURIComponent(company)}`)).rows;
    this.seed();
    this.runSchedules();
    await new Promise((r) => setTimeout(r, 120));
    return [...this.store.values()].filter((d) => d.company === company).sort((a, b) => a.productCode.localeCompare(b.productCode)).map((d) => ({
      code: d.productCode, name: d.productName, itemCategory: d.itemCategoryCode, type: d.productType, baseUom: d.baseUom, status: d.lifecycleStatus,
      completeness: d.completenessPct, scheduledStatus: d.scheduledStatus || null, price: d.isSellable ? d.baseSalesPrice : null, currency: d.salesCurrency,
      hasImage: !!d.imageRef, imageVersion: 0,
    }));
  }

  async load(company: string, code: string): Promise<ReleasedProduct | null> {
    if (!this.demo) {
      try { return await this.api.get<ReleasedProduct>(`/released-products/${encodeURIComponent(company)}/${encodeURIComponent(code)}`); }
      catch (e) { if ((e as { status?: number }).status === 404) return null; throw e; }
    }
    this.seed();
    this.runSchedules();
    const d = this.store.get(this.key(company, code));
    return d ? structuredClone({ ...d, _version: d._version ?? 1 }) : null;
  }

  /** Every product's identifiers, for the duplicate checks and the Replaced By lookup. */
  async refs(): Promise<ProductRef[]> {
    if (!this.demo) return (await this.api.get<{ rows: ProductRef[] }>('/released-products/refs')).rows;
    this.seed();
    const seen = new Map<number, ProductRef>();
    for (const d of this.store.values()) if (!seen.has(d.productId!)) seen.set(d.productId!, refOf(d));
    return [...seen.values()].sort((a, b) => a.productCode.localeCompare(b.productCode));
  }

  blank(company: string): ReleasedProduct { return blankProduct(company, TODAY, company); }

  /** The product number a new product will probably get. */
  nextNumber(itemCategory: string): string {
    if (!itemCategory) return '';
    this.seed();
    const n = Math.max(10, ...[...this.store.values()].filter((d) => d.itemCategoryCode === itemCategory).map((d) => Number(d.productCode.replace(/\D/g, ''))));
    return formatNumber(itemCategory, n + 1);
  }

  async create(d: ReleasedProduct): Promise<ReleasedProduct> {
    if (!this.demo) { const out = await this.api.post<ReleasedProduct>('/released-products', d); this.changed(); return out; }
    this.seed();
    const x = structuredClone(d);
    x.productCode = this.nextNumber(x.itemCategoryCode);
    x.productId = Math.max(100, ...[...this.store.values()].map((p) => p.productId ?? 0)) + 1;
    Object.assign(x, { lifecycleStatus: 'Draft', versionNo: 1, firstTransactionAt: '', submittedBy: '', releasedTo: [x.company] });
    this.validate(x, null);
    const now = new Date().toISOString();
    Object.assign(x, { createdBy: this.user().name, createdAt: now, modifiedBy: this.user().name, modifiedAt: now, _version: 1 });
    this.store.set(this.key(x.company, x.productCode), x);
    this.changed(x);
    return structuredClone(x);
  }

  async save(d: ReleasedProduct): Promise<ReleasedProduct> {
    if (!this.demo) {
      const out = await this.api.put<ReleasedProduct>(`/released-products/${encodeURIComponent(d.company)}/${encodeURIComponent(d.productCode)}`, d);
      this.changed();
      return out;
    }
    const original = this.store.get(this.key(d.company, d.productCode));
    if (!original) throw new ProductError('That product no longer exists.', {}, 404);
    if ((d._version ?? 1) !== (original._version ?? 1)) throw new ProductError('Someone else saved this product after you opened it. Reload to see their changes.', {}, 409);
    const x = structuredClone(d);
    this.validate(x, original);
    Object.assign(x, { modifiedBy: this.user().name, modifiedAt: new Date().toISOString(), _version: (original._version ?? 1) + 1 });
    this.store.set(this.key(x.company, x.productCode), x);
    this.syncGlobal(x);
    this.changed(x);
    return structuredClone(x);
  }

  async transition(d: ReleasedProduct, input: TransitionInput): Promise<ReleasedProduct> {
    if (!this.demo) {
      const out = await this.api.post<ReleasedProduct>(`/released-products/${encodeURIComponent(d.company)}/${encodeURIComponent(d.productCode)}/transition`, { ...input, _version: d._version });
      this.changed();
      return out;
    }
    const x = structuredClone(this.store.get(this.key(d.company, d.productCode))!);
    normalize(x);
    const u = this.user();
    const others = (await this.refs()).filter((o) => o.productId !== x.productId);
    const err = transitionError(x, input, { id: u.id, role: u.role }, TODAY, productProblems(x, { today: TODAY, others, role: u.role }, Object.keys(x.sites)[0]));
    if (err) throw new ProductError(err);
    applyTransition(x, input, u, TODAY);
    normalize(x);
    Object.assign(x, { modifiedBy: u.name, modifiedAt: new Date().toISOString(), _version: (x._version ?? 1) + 1 });
    this.store.set(this.key(x.company, x.productCode), x);
    this.syncGlobal(x);
    this.changed(x);
    return structuredClone(x);
  }

  async cancelSchedule(d: ReleasedProduct): Promise<ReleasedProduct> {
    if (!this.demo) {
      const out = await this.api.post<ReleasedProduct>(`/released-products/${encodeURIComponent(d.company)}/${encodeURIComponent(d.productCode)}/cancel-schedule`, {});
      this.changed();
      return out;
    }
    const x = this.store.get(this.key(d.company, d.productCode))!;
    cancelSchedule(x);
    x._version = (x._version ?? 1) + 1;
    this.syncGlobal(x);
    this.changed(x);
    return structuredClone(x);
  }

  /** Release to another company: its company and site values start from that company's defaults. */
  async release(d: ReleasedProduct, to: string): Promise<ReleasedProduct> {
    if (!this.demo) {
      const out = await this.api.post<ReleasedProduct>(`/released-products/${encodeURIComponent(d.productCode)}/release`, { company: to });
      this.changed();
      return out;
    }
    if (this.store.has(this.key(to, d.productCode))) throw new ProductError(`${d.productCode} is already released to ${to}.`, {}, 409);
    const src = this.store.get(this.key(d.company, d.productCode))!;
    const fresh = blankProduct(to, TODAY, src.ownerCompanyId);
    const x: ReleasedProduct = structuredClone({ ...src, company: to, sites: fresh.sites, vendors: [] });
    for (const k of ['purchCurrency', 'salesCurrency', 'shipSiteId', 'primaryVendorId', 'baseSalesPrice', 'stdPurchPrice', 'buyerGroupId', 'priceGroupId', 'discountGroupId', 'allowNegative'] as const) {
      (x as unknown as Record<string, unknown>)[k] = (fresh as unknown as Record<string, unknown>)[k];
    }
    for (const s of Object.values(x.sites)) Object.assign(s, blankSite(x), { planningMethod: x.isStocked ? 'Reorder Point' : 'None' });
    normalize(x);
    this.store.set(this.key(to, x.productCode), x);
    const companies = [...this.store.values()].filter((p) => p.productId === x.productId).map((p) => p.company).sort();
    for (const p of this.store.values()) if (p.productId === x.productId) p.releasedTo = companies;
    this.changed(x);
    return structuredClone(x);
  }

  /** Deletes a draft release (the last release removes the product). */
  async remove(d: ReleasedProduct): Promise<void> {
    if (!this.demo) {
      await this.api.delete(`/released-products/${encodeURIComponent(d.company)}/${encodeURIComponent(d.productCode)}`);
      this.changed();
      return;
    }
    if (d.firstTransactionAt) throw new ProductError(`${d.productCode} has stock transactions, so it can't be deleted. Phase it out instead.`);
    if (d.lifecycleStatus !== 'Draft') throw new ProductError(`Only draft products can be deleted. ${d.productCode} is ${d.lifecycleStatus}.`);
    this.store.delete(this.key(d.company, d.productCode));
    const rest = [...this.store.values()].filter((p) => p.productId === d.productId);
    for (const p of rest) p.releasedTo = rest.map((x) => x.company).sort();
    this.changed(null, `${d.company}-${d.productCode}`);
  }

  /** Demo mode: Release on Global Products (see page-actions). */
  async releaseGlobal(products: Row[], company: string): Promise<{ released: number; skipped: number }> {
    this.seed();
    let released = 0;
    for (const g of products) {
      const name = String(g['name'] ?? '').trim();
      const existing = [...this.store.values()].find((d) => d.productName.toLowerCase() === name.toLowerCase());
      if (existing) {
        if (this.store.has(this.key(company, existing.productCode))) continue;
        await this.release(existing, company);
      } else {
        const d = this.blank(company);
        d.productName = name.slice(0, 120);
        d.itemCategoryCode = ITEM_CATEGORY_FOR[String(g['category'] ?? '')] ?? 'TRD';
        d.productType = g['type'] === 'Service' ? 'Service' : 'Item';
        applyCategoryDefaults(d);
        await this.create(d);
      }
      released++;
    }
    return { released, skipped: products.length - released };
  }

  /* ---------------- Image and attachments ---------------- */
  checkImage(file: File): string {
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') return 'The product image must be a JPG or PNG.';
    if (file.size > IMAGE_MAX_BYTES) return 'The product image must be 5 MB or smaller.';
    return '';
  }
  checkDoc(file: File): string {
    if (!DOC_TYPES_ALLOWED.includes(file.type)) return `${file.name}: attach a PDF, image, text, Word or Excel file.`;
    if (file.size > DOC_MAX_BYTES) return `${file.name} is larger than 10 MB.`;
    return '';
  }

  /** A URL the page can show for the product image (object URL when it comes from the API). */
  async imageUrl(code: string, ref: string): Promise<string> {
    if (!ref) return '';
    if (this.demo || ref.startsWith('data:')) return ref;
    const cached = this.images.get(ref);
    if (cached) return cached;
    const url = URL.createObjectURL(await this.api.blob(ref.replace(/^\/api/, '')));
    this.images.set(ref, url);
    return url;
  }

  async setImage(d: ReleasedProduct, file: File | null): Promise<void> {
    if (!this.demo) {
      if (file) await this.api.upload('PUT', `/released-products/${encodeURIComponent(d.productCode)}/image`, file);
      else await this.api.delete(`/released-products/${encodeURIComponent(d.productCode)}/image`);
      return;
    }
    const url = file ? await readAsDataUrl(file) : '';
    for (const p of this.store.values()) if (p.productId === d.productId) p.imageRef = url;
  }

  async uploadDoc(d: ReleasedProduct, file: File, docType: string): Promise<DocRow> {
    if (!this.demo) {
      return this.api.upload<DocRow>('POST', `/released-products/${encodeURIComponent(d.productCode)}/docs`, file, { 'X-File-Name': encodeURIComponent(file.name), 'X-Doc-Type': docType });
    }
    const all = [...this.store.values()].filter((p) => p.productId === d.productId);
    const version = Math.max(0, ...all[0].docs.filter((x) => x.fileName.toLowerCase() === file.name.toLowerCase()).map((x) => x.version)) + 1;
    const row: DocRow = {
      id: `doc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, docType, fileName: file.name, mime: file.type, size: file.size, version,
      scanStatus: 'Pending', uploadedBy: this.user().name, uploadedAt: new Date().toISOString(), dataUrl: await readAsDataUrl(file),
    };
    for (const p of all) p.docs = [...p.docs, row];
    return row;
  }

  /** Downloads an attachment to the person's device. */
  async downloadDoc(d: ReleasedProduct, doc: DocRow): Promise<void> {
    const url = this.demo ? doc.dataUrl ?? '' : URL.createObjectURL(await this.api.blob(`/released-products/${encodeURIComponent(d.productCode)}/docs/${encodeURIComponent(doc.id)}`));
    if (!url) throw new ProductError('This file is not available in the preview.');
    const a = document.createElement('a');
    a.href = url; a.download = doc.fileName; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    if (!this.demo) setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  /* ---------------- Demo helpers ---------------- */
  private validate(x: ReleasedProduct, original: ReleasedProduct | null) {
    normalize(x);
    const u = this.user();
    const others = [...new Map([...this.store.values()].filter((o) => o.productId !== x.productId).map((o) => [o.productId, refOf(o)])).values()];
    if (original && u.role !== 'superadmin' && x.allowNegative !== original.allowNegative) throw new ProductError('Only a Super Admin can change Allow Negative Stock.', { allowNegative: 'Super Admin only.' }, 403);
    const p = productProblems(x, { today: TODAY, others, role: u.role, original }, Object.keys(x.sites)[0]);
    const n = Object.keys(p.errors).length;
    if (n) throw new ProductError(n === 1 ? Object.values(p.errors)[0] : `Fix ${n} fields: ${Object.values(p.errors)[0]}`, p.errors);
  }
  /** Global values are shared by every company the product is released to. */
  private syncGlobal(x: ReleasedProduct) {
    for (const p of this.store.values()) {
      if (p.productId !== x.productId || p === x || p.company === x.company) continue;
      const keep: Record<string, unknown> = {};
      for (const k of [...COMPANY_KEYS, 'company', 'sites', 'vendors']) keep[k] = (p as unknown as Record<string, unknown>)[k];
      const adj = new Map(p.variants.map((v) => [v.id, v.variantPriceAdj]));
      Object.assign(p, structuredClone(x), keep);
      for (const v of p.variants) v.variantPriceAdj = adj.get(v.id) ?? 0;
      p._version = x._version;
      normalize(p);
    }
    void SITE_KEYS;
  }
  private runSchedules() {
    for (const d of this.store.values()) if (applySchedule(d, TODAY)) normalize(d);
  }
  /** Keeps the shared list rows (search, KPIs, Global Products' related grid) in step. */
  private changed(x?: ReleasedProduct | null, removed?: string) {
    this.version.update((v) => v + 1);
    if (!this.demo) { this.data.invalidate(MOD, PAGE); return; }
    const rows = this.data.rows(MOD, PAGE);
    if (removed) { const i = rows.findIndex((r) => r._id === removed); if (i >= 0) rows.splice(i, 1); }
    if (x) {
      for (const p of this.store.values()) {
        if (p.productId !== x.productId) continue;
        const row = listRow(p) as unknown as Row;
        const i = rows.findIndex((r) => r._id === row._id);
        if (i >= 0) rows[i] = row; else rows.unshift(row);
      }
    }
    this.data.version.update((v) => v + 1);
  }
}

/** Defaults that follow Item Category and Product Type on a new product. */
export { applyCategoryDefaults };

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new ProductError(`${file.name} couldn't be read. Try another file.`));
    r.readAsDataURL(file);
  });
}
