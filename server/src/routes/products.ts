import { Router } from 'express';
import { ITEM_CATEGORY_FOR } from '../../../src/app/core/product-data';
import { listRow } from '../../../src/app/core/product-rules';
import { COMPANY_MAP } from '../../../src/app/core/product-masters';
import { canChangePage } from '../../../src/app/core/permission-rules';
import { audit } from '../auth';
import { type Db, tx } from '../db';
import { badRequest, forbidden } from '../errors';
import { draftFrom, insertNewProduct, readProduct, releaseToCompany, syncListRows } from '../product-store';
import type { RecordRow } from './records';

const MODULE = 'product-management';

export function productRoutes(db: Db) {
  const r = Router();

  /**
   * Release Global Products to a company. A product already in Released Products (same name) is released to the
   * company if it isn't yet; otherwise a new Draft released product is created from it.
   * Body: { ids: ["P-010010", ...], company?: "AE01" }
   */
  r.post('/products/release', async (req, res) => {
    if (!canChangePage(req.user!.roleKey, MODULE, 'released-products')) throw forbidden();
    const ids = req.body?.ids;
    const company = String(req.body?.company ?? 'AE01').toUpperCase();
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) throw badRequest('Send { "ids": ["P-..."] } with at least one product number.');
    const { rows: co } = await db.query('SELECT 1 FROM company WHERE id = $1', [company]);
    if (!co.length || !COMPANY_MAP.has(company)) throw badRequest(`Products can be released to ${[...COMPANY_MAP.keys()].join(', ')}.`);

    const out = await tx(db, async (c) => {
      const { rows: products } = await c.query<RecordRow>(
        `SELECT record_id, data, version, updated_at FROM record WHERE module_id = $1 AND page_id = 'products' AND record_id = ANY($2) ORDER BY record_id`, [MODULE, ids]);
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`release:${company}`]);
      const created = [];
      for (const p of products) {
        const name = String(p.data.name ?? '');
        const { rows: [existing] } = await c.query<{ product_code: string }>('SELECT product_code FROM product WHERE lower(product_name) = lower($1) ORDER BY product_id LIMIT 1', [name]);
        let code = existing?.product_code;
        if (code) {
          if (!(await releaseToCompany(c, code, company))) continue;
        } else {
          const d = draftFrom(company, name, ITEM_CATEGORY_FOR[String(p.data.category ?? '')] ?? 'TRD', String(p.data.type ?? 'Item'));
          await insertNewProduct(c, d, req.user!.id);
          code = d.productCode;
        }
        await syncListRows(c, code, req.user!.id);
        created.push(listRow((await readProduct(c, company, code))!));
      }
      await audit(c, req.user!.id, 'release', { moduleId: MODULE, pageId: 'products', detail: { company, products: products.map((p) => p.record_id), released: created.map((x) => x._id) } });
      return { released: created.length, skipped: products.length - created.length, notFound: ids.length - products.length, rows: created };
    });
    res.json(out);
  });

  return r;
}
