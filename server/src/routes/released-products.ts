import express, { Router } from 'express';
import { type ReleasedProduct, DOC_MAX_BYTES, DOC_TYPES, DOC_TYPES_ALLOWED, IMAGE_MAX_BYTES, applyCategoryDefaults, blankProduct, formatNumber, FIELD_MAP } from '../../../src/app/core/product-data';
import {
  type TransitionInput, applyTransition, cancelSchedule, normalize, productProblems, transitionError,
} from '../../../src/app/core/product-rules';
import { COMPANY_MAP, ITEM_CATEGORY_MAP } from '../../../src/app/core/product-masters';
import { canChangePage } from '../../../src/app/core/permission-rules';
import { TODAY } from '../../../src/app/core/registry';
import { audit } from '../auth';
import { type Db, type Tx, tx } from '../db';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../errors';
import { allRefs, applyDueSchedules, insertNewProduct, readProduct, refsFor, releaseToCompany, syncListRows, writeProduct } from '../product-store';

const MODULE = 'product-management';
const PAGE = 'released-products';
type User = NonNullable<Express.Request['user']>;

/** Fills a product from the request on top of a base, keeping only known keys with the right shape. */
function fromBody(body: unknown, base: ReleasedProduct): ReleasedProduct {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Send the product as a JSON object.');
  const src = body as Record<string, unknown>;
  const d = structuredClone(base) as unknown as Record<string, unknown>;
  for (const k of Object.keys(base)) {
    if (['company', 'releasedTo', 'productId', 'productCode', 'createdBy', 'createdAt', 'modifiedBy', 'modifiedAt', 'imageRef', '_version', 'firstTransactionAt', 'versionNo',
      'lifecycleStatus', 'statusEffDate', 'scheduledStatus', 'scheduledOn', 'submittedBy', 'completenessPct', 'isVariantMaster', 'attributeSetId'].includes(k)) continue;
    const v = src[k];
    if (v === undefined) continue;
    const want = (base as unknown as Record<string, unknown>)[k];
    if (k === 'sites') {
      if (!v || typeof v !== 'object') throw badRequest('sites must be an object keyed by site.');
      const sites = d['sites'] as Record<string, Record<string, unknown>>;
      for (const [sid, sv] of Object.entries(v as Record<string, Record<string, unknown>>)) {
        if (!sites[sid]) throw badRequest(`Site ${sid} doesn't belong to company ${base.company}.`);
        for (const sk of Object.keys(sites[sid])) {
          if (sv?.[sk] === undefined || ['abcClass', 'avgCost', 'lastPurchCost'].includes(sk)) continue; // system values
          sites[sid][sk] = coerce(sk, sv[sk], sites[sid][sk]);
        }
      }
      continue;
    }
    if (Array.isArray(want)) { if (!Array.isArray(v)) throw badRequest(`${k} must be a list.`); d[k] = k === 'salesChannels' ? v.map(String) : v; continue; }
    if (k === 'attributes') { if (!v || typeof v !== 'object' || Array.isArray(v)) throw badRequest('attributes must be an object.'); d[k] = Object.fromEntries(Object.entries(v).map(([a, b]) => [a, String(b ?? '')])); continue; }
    d[k] = coerce(k, v, want);
  }
  return d as unknown as ReleasedProduct;
}
/** Shapes a value like the field's default: text, number (or null), true/false. */
function coerce(k: string, v: unknown, want: unknown): unknown {
  const label = FIELD_MAP.get(k)?.label ?? k;
  if (typeof want === 'boolean') { if (typeof v !== 'boolean') throw badRequest(`${label} must be true or false.`, { fields: { [k]: 'Must be true or false.' } }); return v; }
  if (typeof want === 'number' || want === null) {
    if (v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) throw badRequest(`${label} must be a number.`, { fields: { [k]: 'Must be a number.' } });
    return n;
  }
  return typeof v === 'string' ? v.trim() : String(v ?? '');
}

export function releasedProductRoutes(db: Db) {
  const r = Router();
  const mustChange = (u: User) => { if (!canChangePage(u.roleKey, MODULE, PAGE)) throw forbidden(); };
  const company = (code: unknown) => {
    const c = String(code ?? '').toUpperCase();
    if (!COMPANY_MAP.has(c)) throw badRequest('Choose a valid company.');
    return c;
  };
  const load = async (q: Db | Tx, co: string, code: string) => {
    const d = await readProduct(q, co, code);
    if (!d) throw notFound(`${code} isn't released to ${co}.`);
    return d;
  };
  const check = async (q: Db | Tx, d: ReleasedProduct, u: User, original: ReleasedProduct | null) => {
    normalize(d);
    const others = await refsFor(q, d);
    const p = productProblems(d, { today: TODAY, others, role: u.roleKey, original }, Object.keys(d.sites)[0]);
    const n = Object.keys(p.errors).length;
    if (n) {
      const first = Object.values(p.errors)[0];
      throw badRequest(n === 1 ? first : `Fix ${n} fields: ${first}`, { fields: p.errors, warnings: p.warnings });
    }
    return p;
  };
  const run = <T>(fn: (c: Tx) => Promise<T>) => tx(db, fn);

  /* ---------------- Image (JPG/PNG ≤ 5 MB): registered first so /:code/image isn't read as /:company/:code ---------------- */
  const raw = (limit: number) => express.raw({ type: () => true, limit });
  const productIdOf = async (q: Db | Tx, code: string) => {
    const { rows: [p] } = await q.query<{ product_id: number }>('SELECT product_id FROM product WHERE product_code = $1', [code.toUpperCase()]);
    if (!p) throw notFound(`${code} does not exist.`);
    return Number(p.product_id);
  };

  r.get('/released-products/:code/image', async (req, res) => {
    const id = await productIdOf(db, req.params.code);
    const { rows: [img] } = await db.query<{ mime_type: string; bytes: Buffer; updated_at: Date }>('SELECT mime_type, bytes, updated_at FROM product_image WHERE product_id = $1', [id]);
    if (!img) throw notFound('This product has no image.');
    res.set({ 'Content-Type': img.mime_type, 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'", 'Last-Modified': img.updated_at.toUTCString() });
    res.send(img.bytes);
  });

  r.put('/released-products/:code/image', raw(IMAGE_MAX_BYTES + 1), async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim();
    if (mime !== 'image/png' && mime !== 'image/jpeg') throw badRequest('The product image must be a JPG or PNG.', { fields: { imageRef: 'JPG or PNG only.' } });
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw badRequest('Send the image file as the request body.');
    if (bytes.length > IMAGE_MAX_BYTES) throw badRequest('The product image must be 5 MB or smaller.', { fields: { imageRef: 'Too large.' } });
    if (!sniff(bytes, mime)) throw badRequest("That file isn't a valid " + (mime === 'image/png' ? 'PNG' : 'JPG') + ' image.');
    const code = req.params.code.toUpperCase();
    await run(async (c) => {
      const id = await productIdOf(c, code);
      await c.query(`INSERT INTO product_image (product_id, mime_type, bytes, updated_by) VALUES ($1, $2, $3, $4)
        ON CONFLICT (product_id) DO UPDATE SET mime_type = EXCLUDED.mime_type, bytes = EXCLUDED.bytes, updated_at = now(), updated_by = EXCLUDED.updated_by`, [id, mime, bytes, u.id]);
      await c.query(`UPDATE product SET image_ref = $2, row_version = row_version + 1, modified_by = $3, modified_at = now() WHERE product_id = $1`, [id, `/api/released-products/${code}/image`, u.id]);
      await audit(c, u.id, 'image', { moduleId: MODULE, pageId: PAGE, recordId: code, detail: { size: bytes.length } });
    });
    res.status(204).end();
  });

  r.delete('/released-products/:code/image', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    await run(async (c) => {
      const id = await productIdOf(c, req.params.code);
      await c.query('DELETE FROM product_image WHERE product_id = $1', [id]);
      await c.query('UPDATE product SET image_ref = NULL, row_version = row_version + 1, modified_by = $2, modified_at = now() WHERE product_id = $1', [id, u.id]);
    });
    res.status(204).end();
  });

  /** Released products of a company: ?company=AE01 */
  r.get('/released-products', async (req, res) => {
    const co = company(req.query.company ?? 'AE01');
    await applyDueSchedules(db, run);
    const { rows } = await db.query(
      `SELECT p.product_code AS code, p.product_name AS name, p.item_category_code AS "itemCategory", p.product_type AS type, p.base_uom AS "baseUom",
              p.lifecycle_status AS status, p.completeness_pct::float AS completeness, p.scheduled_status AS "scheduledStatus",
              CASE WHEN pc.is_sellable THEN pc.base_sales_price::float END AS price, pc.sales_currency AS currency,
              EXISTS (SELECT 1 FROM product_image i WHERE i.product_id = p.product_id) AS "hasImage", p.row_version AS "imageVersion"
       FROM product p JOIN product_company pc ON pc.product_id = p.product_id AND pc.company_id = $1 ORDER BY p.product_code`, [co]);
    res.json({ rows });
  });

  /** Every product's number, name and identifiers: for the duplicate checks and the Replaced By lookup. */
  r.get('/released-products/refs', async (_req, res) => { res.json({ rows: await allRefs(db) }); });

  /** A new product's defaults for a company. */
  r.get('/released-products/blank', async (req, res) => {
    const co = company(req.query.company ?? 'AE01');
    res.json(blankProduct(co, TODAY, co));
  });

  r.get('/released-products/:company/:code', async (req, res) => {
    await applyDueSchedules(db, run);
    res.json(await load(db, company(req.params.company), req.params.code.toUpperCase()));
  });

  /** Create: the product number comes from the Item Category's number sequence. */
  r.post('/released-products', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const co = company(req.body?.company);
    // Defaults that follow the Item Category and Product Type, then whatever was sent.
    const base = blankProduct(co, TODAY, co);
    base.itemCategoryCode = String(req.body?.itemCategoryCode ?? '');
    if (req.body?.productType === 'Service') base.productType = 'Service';
    applyCategoryDefaults(base);
    const d = fromBody(req.body, base);
    d.lifecycleStatus = 'Draft'; d.versionNo = 1; d.firstTransactionAt = ''; d.submittedBy = '';
    if (!ITEM_CATEGORY_MAP.has(d.itemCategoryCode)) throw badRequest('Choose the Item Category.', { fields: { itemCategoryCode: 'Item Category is required.' } });
    const out = await run(async (c) => {
      const { rows } = await c.query<{ last_number: number }>('SELECT last_number FROM item_category WHERE code = $1', [d.itemCategoryCode]);
      d.productCode = formatNumber(d.itemCategoryCode, rows[0].last_number + 1);
      await check(c, d, u, null);
      await insertNewProduct(c, d, u.id);
      await audit(c, u.id, 'create', { moduleId: MODULE, pageId: PAGE, recordId: `${co}-${d.productCode}` });
      await syncListRows(c, d.productCode, u.id);
      return load(c, co, d.productCode);
    });
    res.status(201).json(out);
  });

  /** Update. Send `_version` to be told (409) if someone else saved the product first. */
  r.put('/released-products/:company/:code', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const co = company(req.params.company);
    const code = req.params.code.toUpperCase();
    const out = await run(async (c) => {
      await c.query('SELECT 1 FROM product WHERE product_code = $1 FOR UPDATE', [code]);
      const original = await load(c, co, code);
      if (req.body?._version !== undefined && Number(req.body._version) !== original._version) {
        throw conflict('Someone else saved this product after you opened it. Reload to see their changes.');
      }
      const d = fromBody(req.body, original);
      if (u.roleKey !== 'superadmin' && d.allowNegative !== original.allowNegative) throw forbidden('Only a Super Admin can change Allow Negative Stock.');
      await check(c, d, u, original);
      await writeProduct(c, d, u.id, false);
      const changed = Object.keys(d).filter((k) => JSON.stringify((d as never)[k]) !== JSON.stringify((original as never)[k]));
      await audit(c, u.id, 'update', { moduleId: MODULE, pageId: PAGE, recordId: `${co}-${code}`, detail: { changed, reason: d.changeReason } });
      await syncListRows(c, code, u.id);
      return load(c, co, code);
    });
    res.json(out);
  });

  /** Workflow: { action, reason?, effectiveDate?, replacedById? }. Future dates are scheduled. */
  r.post('/released-products/:company/:code/transition', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const co = company(req.params.company);
    const code = req.params.code.toUpperCase();
    const input: TransitionInput = {
      action: req.body?.action, reason: req.body?.reason ? String(req.body.reason) : '', effectiveDate: req.body?.effectiveDate ? String(req.body.effectiveDate) : '',
      ...(req.body?.replacedById !== undefined ? { replacedById: req.body.replacedById === null ? null : Number(req.body.replacedById) } : {}),
    };
    const out = await run(async (c) => {
      await c.query('SELECT 1 FROM product WHERE product_code = $1 FOR UPDATE', [code]);
      const d = await load(c, co, code);
      if (req.body?._version !== undefined && Number(req.body._version) !== d._version) throw conflict('Someone else changed this product after you opened it. Reload and try again.');
      normalize(d);
      const problems = productProblems(d, { today: TODAY, others: await refsFor(c, d), role: u.roleKey, original: null }, Object.keys(d.sites)[0]);
      const err = transitionError(d, input, { id: u.id, role: u.roleKey }, TODAY, problems);
      if (err) throw badRequest(err);
      if (input.replacedById != null && !(await allRefs(c, [input.replacedById])).length) throw badRequest('The replacement product does not exist.');
      const before = d.lifecycleStatus;
      applyTransition(d, input, { id: u.id, name: u.name }, TODAY);
      normalize(d);
      await writeProduct(c, d, u.id, false);
      await audit(c, u.id, 'workflow', { moduleId: MODULE, pageId: PAGE, recordId: `${co}-${code}`, detail: { action: input.action, from: before, to: d.scheduledStatus || d.lifecycleStatus, scheduledOn: d.scheduledOn || null, reason: input.reason } });
      await syncListRows(c, code, u.id);
      return load(c, co, code);
    });
    res.json(out);
  });

  r.post('/released-products/:company/:code/cancel-schedule', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const co = company(req.params.company);
    const code = req.params.code.toUpperCase();
    const out = await run(async (c) => {
      const d = await load(c, co, code);
      if (!d.scheduledStatus) throw badRequest('No status change is scheduled.');
      cancelSchedule(d);
      await writeProduct(c, d, u.id, false);
      await audit(c, u.id, 'workflow', { moduleId: MODULE, pageId: PAGE, recordId: `${co}-${code}`, detail: { action: 'cancel-schedule' } });
      return load(c, co, code);
    });
    res.json(out);
  });

  /** Release an existing product to another company: { company }. Company and site values start from that company's defaults. */
  r.post('/released-products/:code/release', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const to = company(req.body?.company);
    const code = req.params.code.toUpperCase();
    const out = await run(async (c) => {
      const { rows } = await c.query('SELECT 1 FROM product WHERE product_code = $1', [code]);
      if (!rows.length) throw notFound(`${code} does not exist.`);
      if (!(await releaseToCompany(c, code, to))) throw conflict(`${code} is already released to ${to}.`);
      await audit(c, u.id, 'release', { moduleId: MODULE, pageId: PAGE, recordId: `${to}-${code}` });
      await syncListRows(c, code, u.id);
      return load(c, to, code);
    });
    res.status(201).json(out);
  });

  /** Delete a release. Only drafts without stock transactions can be deleted; the last release removes the product. */
  r.delete('/released-products/:company/:code', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const co = company(req.params.company);
    const code = req.params.code.toUpperCase();
    await run(async (c) => {
      const d = await load(c, co, code);
      if (d.firstTransactionAt) throw badRequest(`${code} has stock transactions, so it can't be deleted. Phase it out instead.`);
      if (d.lifecycleStatus !== 'Draft') throw badRequest(`Only draft products can be deleted. ${code} is ${d.lifecycleStatus}.`);
      const { rows } = await c.query('SELECT 1 FROM product WHERE replaced_by_id = $1', [d.productId]);
      if (rows.length) throw badRequest(`${code} is set as the replacement for another product.`);
      if (d.releasedTo.length > 1) await c.query('DELETE FROM product_company WHERE product_id = $1 AND company_id = $2', [d.productId, co]);
      else await c.query('DELETE FROM product WHERE product_id = $1', [d.productId]);
      await c.query(`DELETE FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = $3`, [MODULE, PAGE, `${co}-${code}`]);
      await audit(c, u.id, 'delete', { moduleId: MODULE, pageId: PAGE, recordId: `${co}-${code}` });
      await syncListRows(c, code, u.id);
    });
    res.status(204).end();
  });

  /* ---------------- Attachments (versioned) ---------------- */
  /** Upload: body is the file; headers X-File-Name (URL-encoded) and X-Doc-Type. The same file name again becomes the next version. */
  r.post('/released-products/:code/docs', raw(DOC_MAX_BYTES + 1), async (req, res) => {
    const u = req.user!;
    mustChange(u);
    const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim();
    let name = '';
    try { name = decodeURIComponent(String(req.headers['x-file-name'] ?? '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 200); } catch { name = ''; }
    const docType = String(req.headers['x-doc-type'] ?? 'Other');
    if (!name) throw badRequest('Send the file name in the X-File-Name header.');
    if (!DOC_TYPES.includes(docType)) throw badRequest(`Attachment type must be one of ${DOC_TYPES.join(', ')}.`);
    if (!DOC_TYPES_ALLOWED.includes(mime)) throw badRequest('Attach a PDF, image, text, Word or Excel file.');
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw badRequest('The file is empty.');
    if (bytes.length > DOC_MAX_BYTES) throw badRequest('Attachments can be up to 10 MB.');
    const code = req.params.code.toUpperCase();
    const doc = await run(async (c) => {
      const id = await productIdOf(c, code);
      const { rows: [v] } = await c.query<{ n: number }>('SELECT coalesce(max(version), 0) + 1 AS n FROM product_doc WHERE product_id = $1 AND lower(file_name) = lower($2)', [id, name]);
      const line = `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      // Virus scan: files wait as Pending until a scanning service is connected (see server/README.md).
      await c.query(`INSERT INTO product_doc (product_id, line_id, doc_type, file_name, mime_type, version, scan_status, bytes, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, 'Pending', $7, $8)`,
        [id, line, docType, name, mime, v.n, bytes, u.id]);
      await c.query('UPDATE product SET row_version = row_version + 1, modified_by = $2, modified_at = now() WHERE product_id = $1', [id, u.id]);
      await audit(c, u.id, 'attach', { moduleId: MODULE, pageId: PAGE, recordId: code, detail: { file: name, version: v.n, size: bytes.length } });
      return { id: line, docType, fileName: name, mime, size: bytes.length, version: v.n, scanStatus: 'Pending', uploadedBy: u.name, uploadedAt: new Date().toISOString() };
    });
    res.status(201).json(doc);
  });

  r.get('/released-products/:code/docs/:line', async (req, res) => {
    const id = await productIdOf(db, req.params.code);
    const { rows: [x] } = await db.query<{ file_name: string; mime_type: string; bytes: Buffer; scan_status: string }>(
      'SELECT file_name, mime_type, bytes, scan_status FROM product_doc WHERE product_id = $1 AND line_id = $2', [id, req.params.line]);
    if (!x) throw notFound('That attachment does not exist.');
    if (x.scan_status === 'Infected') throw new HttpError(423, 'This file failed the virus scan and cannot be downloaded.');
    res.set({ 'Content-Type': x.mime_type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.file_name)}`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
    res.send(x.bytes);
  });

  r.delete('/released-products/:code/docs/:line', async (req, res) => {
    const u = req.user!;
    mustChange(u);
    await run(async (c) => {
      const id = await productIdOf(c, req.params.code);
      const { rowCount } = await c.query('DELETE FROM product_doc WHERE product_id = $1 AND line_id = $2', [id, req.params.line]);
      if (!rowCount) throw notFound('That attachment does not exist.');
      await c.query('UPDATE product_cert SET doc_id = NULL WHERE product_id = $1 AND doc_id = $2', [id, req.params.line]);
      await audit(c, u.id, 'detach', { moduleId: MODULE, pageId: PAGE, recordId: req.params.code.toUpperCase(), detail: { line: req.params.line } });
    });
    res.status(204).end();
  });

  return r;
}

/** Checks the file really starts like a PNG or JPEG. */
function sniff(b: Buffer, mime: string): boolean {
  if (mime === 'image/png') return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}
