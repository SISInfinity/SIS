/**
 * Reads and writes released products in the typed product tables.
 * Column lists come from the shared field specification (FIELDS), so the app, the API and the
 * database agree on every column.
 */
import {
  FIELDS, type ReleasedProduct, type SiteData, blankProduct, blankSite, iso, formatNumber, applyCategoryDefaults,
} from '../../src/app/core/product-data';
import { applySchedule, normalize, type ProductRef, listRow } from '../../src/app/core/product-rules';
import { sitesOf } from '../../src/app/core/product-masters';
import { TODAY } from '../../src/app/core/registry';
import type { Db, Tx } from './db';

type Q = Db | Tx;
type Bag = Record<string, unknown>;
const SYSTEM = new Set(['productId', 'createdBy', 'createdAt', 'modifiedBy', 'modifiedAt', 'imageRef']);
/** [json key, column] per table. */
export const GLOBAL_COLS: [string, string][] = [
  ...FIELDS.filter((f) => f.level === 'Global' && !SYSTEM.has(f.key)).map((f): [string, string] => [f.key, f.col]),
  ['volumeOverride', 'volume_override'], ['scheduledStatus', 'scheduled_status'], ['scheduledOn', 'scheduled_on'], ['submittedBy', 'submitted_by'],
];
export const COMPANY_COLS: [string, string][] = FIELDS.filter((f) => f.level === 'Company').map((f) => [f.key, f.col]);
export const SITE_COLS: [string, string][] = FIELDS.filter((f) => f.level === 'Site' || f.level === 'Warehouse').map((f) => [f.key, f.col]);

const BLANK = blankProduct('AE01', TODAY) as unknown as Bag;
const BLANK_SITE = blankSite() as unknown as Bag;
const DATE_COLS = new Set(FIELDS.filter((f) => f.sql === 'date').map((f) => f.col).concat(['scheduled_on']));

/** JSON value → column value: '' becomes NULL, lists become comma-separated text. */
export function toDb(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? v.join(',') : null;
  if (v === '' || v === undefined) return null;
  return v;
}
const pad = (n: number) => String(n).padStart(2, '0');
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Column value → JSON value, shaped like the blank product's value for that key. */
function fromDb(key: string, col: string, v: unknown, blank: Bag): unknown {
  const want = blank[key];
  if (v === null || v === undefined) return Array.isArray(want) ? [] : typeof want === 'string' ? '' : typeof want === 'boolean' ? false : null;
  if (Array.isArray(want)) return String(v).split(',').filter(Boolean);
  if (v instanceof Date) return DATE_COLS.has(col) ? dateStr(v) : v.toISOString();
  if (typeof want === 'number' || (want === null && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))) return Number(v);
  if (typeof v === 'string') return v.trimEnd();
  return v;
}

/* ---------------- Reading ---------------- */
interface Users { [id: string]: string }
async function userNames(db: Q): Promise<Users> {
  const { rows } = await db.query<{ id: string; name: string }>('SELECT id, name FROM app_user');
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

/** A product as released to a company, or null. Applies any status change that has come due. */
export async function readProduct(db: Q, company: string, code: string): Promise<ReleasedProduct | null> {
  const { rows: [p] } = await db.query<Bag>('SELECT * FROM product WHERE product_code = $1', [code]);
  if (!p) return null;
  const { rows: [pc] } = await db.query<Bag>('SELECT * FROM product_company WHERE product_id = $1 AND company_id = $2', [p['product_id'], company]);
  if (!pc) return null;
  const id = Number(p['product_id']);
  const users = await userNames(db);
  const d = blankProduct(company, TODAY) as unknown as Bag;
  for (const [k, c] of GLOBAL_COLS) d[k] = fromDb(k, c, p[c], BLANK);
  for (const [k, c] of COMPANY_COLS) d[k] = fromDb(k, c, pc[c], BLANK);
  d['productId'] = id;
  d['createdBy'] = users[String(p['created_by'])] ?? ''; d['modifiedBy'] = users[String(p['modified_by'])] ?? '';
  d['createdAt'] = (p['created_at'] as Date).toISOString(); d['modifiedAt'] = (p['modified_at'] as Date).toISOString();
  const { rows: img } = await db.query('SELECT 1 FROM product_image WHERE product_id = $1', [id]);
  d['imageRef'] = img.length ? `/api/released-products/${encodeURIComponent(code)}/image?v=${p['row_version']}` : '';

  const sites: Record<string, SiteData> = {};
  const { rows: siteRows } = await db.query<Bag>('SELECT * FROM product_site WHERE product_id = $1 AND company_id = $2', [id, company]);
  for (const s of sitesOf(company)) sites[String(s.id)] = blankSite(d as unknown as ReleasedProduct);
  for (const r of siteRows) {
    const s = blankSite() as unknown as Bag;
    for (const [k, c] of SITE_COLS) s[k] = fromDb(k, c, r[c], BLANK_SITE);
    sites[String(r['site_id'])] = s as unknown as SiteData;
  }
  d['sites'] = sites;

  const q = async (sql: string, args: unknown[] = [id]) => (await db.query<Bag>(sql, args)).rows;
  d['attributes'] = Object.fromEntries((await q('SELECT attr_code, value FROM product_attribute WHERE product_id = $1')).map((r) => [r['attr_code'], r['value']]));
  d['certs'] = (await q('SELECT * FROM product_cert WHERE product_id = $1 ORDER BY line_id')).map((r) => ({
    id: r['line_id'], certType: r['cert_type'], certNo: r['cert_no'], issuer: r['issuer'] ?? '', validFrom: r['valid_from'] ? dateStr(r['valid_from'] as Date) : '',
    expiry: r['expiry_date'] ? dateStr(r['expiry_date'] as Date) : '', docId: r['doc_id'] ?? '',
  }));
  d['uomConv'] = (await q('SELECT * FROM product_uom_conv WHERE product_id = $1 ORDER BY line_id')).map((r) => ({ id: r['line_id'], fromUom: r['from_uom'], toUom: r['to_uom'], factor: Number(r['factor']) }));
  d['packLevels'] = (await q(`SELECT * FROM product_pack_level WHERE product_id = $1 ORDER BY array_position(ARRAY['Each','Inner','Case','Pallet']::varchar[], level)`)).map((r) => ({
    id: r['line_id'], level: r['level'], uom: r['uom'], qty: Number(r['qty']), gtin: r['gtin'] ?? '',
    length: r['length'] == null ? null : Number(r['length']), width: r['width'] == null ? null : Number(r['width']), height: r['height'] == null ? null : Number(r['height']),
  }));
  d['dimValues'] = (await q('SELECT * FROM variant_dim_value WHERE product_id = $1')).map((r) => ({ id: `dv-${r['dimension']}-${r['value_code']}`, dimension: r['dimension'], value: r['value_code'], allowed: r['allowed'] }));
  d['variants'] = (await q(`SELECT v.*, vc.variant_price_adj FROM product_variant v
      LEFT JOIN product_variant_company vc ON vc.product_id = v.product_id AND vc.line_id = v.line_id AND vc.company_id = $2
      WHERE v.product_id = $1 ORDER BY v.variant_code`, [id, company])).map((r) => ({
    id: r['line_id'], variantCode: r['variant_code'], variantName: r['variant_name'], variantGtin: r['variant_gtin'] ?? '', variantStatus: r['variant_status'],
    variantPriceAdj: r['variant_price_adj'] == null ? 0 : Number(r['variant_price_adj']), variantWeight: r['variant_weight'] == null ? null : Number(r['variant_weight']), dims: r['dims'],
  }));
  d['vendors'] = (await q('SELECT * FROM product_vendor WHERE product_id = $1 AND company_id = $2 ORDER BY priority NULLS LAST, line_id', [id, company])).map((r) => ({
    id: r['line_id'], vendorId: Number(r['vendor_id']), vendorItem: r['vendor_item'] ?? '', leadTime: r['lead_time'], moq: r['moq'] == null ? null : Number(r['moq']),
    price: r['price'] == null ? null : Number(r['price']), ccy: (r['ccy'] as string | null)?.trim() ?? '', validFrom: r['valid_from'] ? dateStr(r['valid_from'] as Date) : '',
    validTo: r['valid_to'] ? dateStr(r['valid_to'] as Date) : '', priority: r['priority'],
  }));
  d['docs'] = (await q('SELECT line_id, doc_type, file_name, mime_type, size, version, scan_status, uploaded_by, uploaded_at FROM product_doc WHERE product_id = $1 ORDER BY uploaded_at, line_id')).map((r) => ({
    id: r['line_id'], docType: r['doc_type'], fileName: r['file_name'], mime: r['mime_type'], size: r['size'], version: r['version'], scanStatus: r['scan_status'],
    uploadedBy: users[String(r['uploaded_by'])] ?? '', uploadedAt: (r['uploaded_at'] as Date).toISOString(),
  }));
  d['releasedTo'] = (await q('SELECT company_id FROM product_company WHERE product_id = $1 ORDER BY company_id')).map((r) => r['company_id']);
  d['company'] = company;
  d['_version'] = Number(p['row_version']);
  return d as unknown as ReleasedProduct;
}

/** Products other than `exceptId` that could clash with this one (name, part number, GTINs, successor). */
export async function refsFor(db: Q, d: ReleasedProduct): Promise<ProductRef[]> {
  const gtins = [d.primaryGtin, ...d.packLevels.map((p) => p.gtin), ...d.variants.map((v) => v.variantGtin)].filter(Boolean);
  const { rows } = await db.query<{ product_id: number }>(
    `SELECT product_id FROM product WHERE lower(product_name) = lower($1) OR primary_gtin = ANY($2) OR product_code = $5
       OR (manufacturer_id = $3 AND lower(mfr_part_no) = lower($4)) OR product_id = $6
     UNION SELECT product_id FROM product_pack_level WHERE gtin = ANY($2)
     UNION SELECT product_id FROM product_variant WHERE variant_gtin = ANY($2)`,
    [d.productName.trim(), gtins, d.manufacturerId, d.mfrPartNo.trim(), d.productCode, d.replacedById]);
  return allRefs(db, rows.map((r) => Number(r.product_id)).filter((x) => x !== d.productId));
}

/** References for the given products, or all products. */
export async function allRefs(db: Q, ids?: number[]): Promise<ProductRef[]> {
  if (ids && !ids.length) return [];
  const { rows } = await db.query<Bag>(
    `SELECT p.product_id, p.product_code, p.product_name, p.manufacturer_id, coalesce(p.mfr_part_no, '') AS mfr_part_no,
            array_remove(array[p.primary_gtin] || coalesce((SELECT array_agg(gtin) FROM product_pack_level k WHERE k.product_id = p.product_id), '{}')
                         || coalesce((SELECT array_agg(variant_gtin) FROM product_variant v WHERE v.product_id = p.product_id), '{}'), NULL) AS gtins
     FROM product p ${ids ? 'WHERE p.product_id = ANY($1)' : ''} ORDER BY p.product_code`, ids ? [ids] : []);
  return rows.map((r) => ({
    productId: Number(r['product_id']), productCode: String(r['product_code']), productName: String(r['product_name']),
    manufacturerId: r['manufacturer_id'] == null ? null : Number(r['manufacturer_id']), mfrPartNo: String(r['mfr_part_no']), gtins: (r['gtins'] as string[]) ?? [],
  }));
}

/* ---------------- Writing ---------------- */
const cols = (pairs: [string, string][], src: Bag) => pairs.map(([k]) => toDb(src[k]));

/** Saves a product for its company. `isNew` inserts the global row; otherwise updates it. Returns the product id. */
export async function writeProduct(c: Tx, d: ReleasedProduct, userId: string, isNew: boolean): Promise<number> {
  const g = d as unknown as Bag;
  let id = d.productId!;
  if (isNew) {
    const names = GLOBAL_COLS.map(([, col]) => col);
    const { rows } = await c.query<{ product_id: number }>(
      `INSERT INTO product (${names.join(', ')}, created_by, modified_by) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}, $${names.length + 1}, $${names.length + 1}) RETURNING product_id`,
      [...cols(GLOBAL_COLS, g), userId]);
    id = Number(rows[0].product_id);
  } else {
    await c.query(
      `UPDATE product SET ${GLOBAL_COLS.map(([, col], i) => `${col} = $${i + 2}`).join(', ')}, modified_by = $${GLOBAL_COLS.length + 2}, modified_at = now(), row_version = row_version + 1 WHERE product_id = $1`,
      [id, ...cols(GLOBAL_COLS, g), userId]);
  }
  await upsertCompany(c, id, d);
  // Global child tables: replaced as a whole.
  await c.query('DELETE FROM product_attribute WHERE product_id = $1', [id]);
  for (const [k, v] of Object.entries(d.attributes)) if (v.trim()) await c.query('INSERT INTO product_attribute (product_id, attr_code, value) VALUES ($1, $2, $3)', [id, k, v.trim()]);
  await c.query('DELETE FROM product_uom_conv WHERE product_id = $1', [id]);
  for (const r of d.uomConv) await c.query('INSERT INTO product_uom_conv (product_id, line_id, from_uom, to_uom, factor) VALUES ($1, $2, $3, $4, $5)', [id, r.id, r.fromUom, r.toUom, r.factor]);
  await c.query('DELETE FROM product_pack_level WHERE product_id = $1', [id]);
  for (const r of d.packLevels) await c.query('INSERT INTO product_pack_level (product_id, line_id, level, uom, qty, gtin, length, width, height) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, r.id, r.level, r.uom, r.qty, toDb(r.gtin), r.length, r.width, r.height]);
  await c.query('DELETE FROM variant_dim_value WHERE product_id = $1', [id]);
  for (const r of d.dimValues) await c.query('INSERT INTO variant_dim_value (product_id, dimension, value_code, allowed) VALUES ($1, $2, $3, $4)', [id, r.dimension, r.value, r.allowed]);
  // Variants keep their rows (numbers are immutable); removed ones are deleted.
  await c.query('DELETE FROM product_variant WHERE product_id = $1 AND NOT (line_id = ANY($2))', [id, d.variants.map((v) => v.id)]);
  for (const v of d.variants) {
    await c.query(
      `INSERT INTO product_variant (product_id, line_id, variant_code, variant_name, variant_gtin, variant_status, variant_weight, dims) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (product_id, line_id) DO UPDATE SET variant_name = EXCLUDED.variant_name, variant_gtin = EXCLUDED.variant_gtin, variant_status = EXCLUDED.variant_status, variant_weight = EXCLUDED.variant_weight`,
      [id, v.id, v.variantCode, v.variantName, toDb(v.variantGtin), v.variantStatus, v.variantWeight, JSON.stringify(v.dims)]);
    await c.query(
      `INSERT INTO product_variant_company (product_id, line_id, company_id, variant_price_adj) VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id, line_id, company_id) DO UPDATE SET variant_price_adj = EXCLUDED.variant_price_adj`, [id, v.id, d.company, v.variantPriceAdj ?? 0]);
  }
  // Attachments are uploaded separately; here only their type changes or they are removed.
  await c.query('DELETE FROM product_doc WHERE product_id = $1 AND NOT (line_id = ANY($2))', [id, d.docs.map((x) => x.id)]);
  for (const x of d.docs) await c.query('UPDATE product_doc SET doc_type = $3 WHERE product_id = $1 AND line_id = $2', [id, x.id, x.docType]);
  await c.query('DELETE FROM product_cert WHERE product_id = $1', [id]);
  for (const r of d.certs) await c.query('INSERT INTO product_cert (product_id, line_id, cert_type, cert_no, issuer, valid_from, expiry_date, doc_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [id, r.id, r.certType, r.certNo, toDb(r.issuer), toDb(r.validFrom), toDb(r.expiry), toDb(r.docId)]);
  // Company child table
  await c.query('DELETE FROM product_vendor WHERE product_id = $1 AND company_id = $2', [id, d.company]);
  for (const r of d.vendors) await c.query(
    'INSERT INTO product_vendor (product_id, company_id, line_id, vendor_id, vendor_item, lead_time, moq, price, ccy, valid_from, valid_to, priority) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
    [id, d.company, r.id, r.vendorId, toDb(r.vendorItem), r.leadTime, r.moq, r.price, toDb(r.ccy), toDb(r.validFrom), toDb(r.validTo), r.priority]);
  return id;
}

/** Inserts or updates the company row and the site rows of one company. */
export async function upsertCompany(c: Tx, id: number, d: ReleasedProduct) {
  const g = d as unknown as Bag;
  const names = COMPANY_COLS.map(([, col]) => col);
  await c.query(
    `INSERT INTO product_company (product_id, company_id, ${names.join(', ')}) VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})
     ON CONFLICT (product_id, company_id) DO UPDATE SET ${names.map((n) => `${n} = EXCLUDED.${n}`).join(', ')}, row_version = product_company.row_version + 1`,
    [id, d.company, ...cols(COMPANY_COLS, g)]);
  const sn = SITE_COLS.map(([, col]) => col);
  for (const [site, s] of Object.entries(d.sites)) {
    await c.query(
      `INSERT INTO product_site (product_id, company_id, site_id, ${sn.join(', ')}) VALUES ($1, $2, $3, ${sn.map((_, i) => `$${i + 4}`).join(', ')})
       ON CONFLICT (product_id, site_id) DO UPDATE SET ${sn.map((n) => `${n} = EXCLUDED.${n}`).join(', ')}`,
      [id, d.company, Number(site), ...cols(SITE_COLS, s as unknown as Bag)]);
  }
}

/** Keeps the Released Products list rows (search, KPIs, related grids) in step with every company the product is released to. */
export async function syncListRows(c: Tx, code: string, userId: string | null) {
  const { rows } = await c.query<{ company_id: string }>('SELECT pc.company_id FROM product_company pc JOIN product p USING (product_id) WHERE p.product_code = $1', [code]);
  await c.query(`DELETE FROM record WHERE module_id = 'product-management' AND page_id = 'released-products' AND data ->> 'code' = $1 AND NOT (data ->> 'company' = ANY($2))`, [code, rows.map((r) => r.company_id)]);
  for (const r of rows) {
    const d = await readProduct(c, r.company_id, code);
    if (!d) continue;
    const { _id, id, ...data } = listRow(d);
    void id;
    await c.query(
      `INSERT INTO record (module_id, page_id, record_id, data, created_by, updated_by) VALUES ('product-management', 'released-products', $1, $2, $3, $3)
       ON CONFLICT (module_id, page_id, record_id) DO UPDATE SET data = EXCLUDED.data, version = record.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [_id, JSON.stringify(data), userId]);
  }
}

/** Applies status changes whose effective date has come (the scheduler). */
export async function applyDueSchedules(db: Db, run: <T>(fn: (c: Tx) => Promise<T>) => Promise<T>) {
  const { rows } = await db.query<{ product_code: string; company_id: string }>(
    `SELECT p.product_code, min(pc.company_id) AS company_id FROM product p JOIN product_company pc USING (product_id)
     WHERE p.scheduled_status IS NOT NULL AND p.scheduled_on <= $1 GROUP BY p.product_code`, [iso(TODAY)]);
  for (const r of rows) {
    await run(async (c) => {
      const d = await readProduct(c, r.company_id, r.product_code);
      if (!d || !applySchedule(d, TODAY)) return;
      normalize(d);
      await writeProduct(c, d, (await c.query<{ id: string }>(`SELECT id FROM app_user WHERE role = 'superadmin' ORDER BY id LIMIT 1`)).rows[0]?.id ?? 'u-superadmin', false);
      await c.query(`INSERT INTO audit_log (user_id, action, module_id, page_id, record_id, detail) VALUES (NULL, 'scheduled_status', 'product-management', 'released-products', $1, $2)`,
        [`${r.company_id}-${r.product_code}`, JSON.stringify({ status: d.lifecycleStatus })]);
      await syncListRows(c, r.product_code, null);
    });
  }
}

/** Gives a new product its number from the Item Category's sequence and saves it as Draft. */
export async function insertNewProduct(c: Tx, d: ReleasedProduct, userId: string): Promise<void> {
  const { rows } = await c.query<{ last_number: number }>('UPDATE item_category SET last_number = last_number + 1 WHERE code = $1 RETURNING last_number', [d.itemCategoryCode]);
  if (!rows[0]) throw new Error(`Unknown item category ${d.itemCategoryCode}`);
  d.productCode = formatNumber(d.itemCategoryCode, rows[0].last_number);
  d.lifecycleStatus = 'Draft'; d.versionNo = 1; d.firstTransactionAt = ''; d.submittedBy = '';
  normalize(d);
  d.productId = await writeProduct(c, d, userId, true);
}

/** A draft product started from a name and an Item Category (used by Release on Global Products). */
export function draftFrom(company: string, name: string, itemCategory: string, type: string): ReleasedProduct {
  const d = blankProduct(company, TODAY, company);
  d.productName = name.slice(0, 120); d.itemCategoryCode = itemCategory; d.productType = type === 'Service' ? 'Service' : 'Item';
  applyCategoryDefaults(d);
  return d;
}

/** Releases an existing product to another company, starting from that company's defaults. Returns false if already released. */
export async function releaseToCompany(c: Tx, code: string, to: string): Promise<boolean> {
  const { rows: [p] } = await c.query<{ product_id: number; company_id: string }>(
    'SELECT p.product_id, min(pc.company_id) AS company_id FROM product p JOIN product_company pc USING (product_id) WHERE p.product_code = $1 GROUP BY p.product_id', [code]);
  if (!p) return false;
  const src = await readProduct(c, p.company_id, code);
  if (!src || src.releasedTo.includes(to)) return false;
  const fresh = blankProduct(to, TODAY, src.ownerCompanyId);
  const d: ReleasedProduct = { ...src, company: to, sites: fresh.sites, vendors: [] };
  // Company values start from the new company's defaults; the product's nature (stocked, sellable, valuation, tracking) carries over.
  for (const k of ['purchCurrency', 'salesCurrency', 'shipSiteId', 'primaryVendorId', 'baseSalesPrice', 'stdPurchPrice', 'buyerGroupId', 'priceGroupId', 'discountGroupId', 'allowNegative'] as const) {
    (d as unknown as Bag)[k] = (fresh as unknown as Bag)[k];
  }
  for (const s of Object.values(d.sites)) Object.assign(s, blankSite(d), { planningMethod: d.isStocked ? 'Reorder Point' : 'None' });
  await upsertCompany(c, Number(p.product_id), d);
  return true;
}
