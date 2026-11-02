import { Router } from 'express';
import { canChangePage } from '../../../src/app/core/permission-rules';
import { audit } from '../auth';
import { type Db, tx } from '../db';
import { badRequest, forbidden } from '../errors';
import { findPage, insertRecord, type RecordRow } from './records';

const MODULE = 'product-management';

export function productRoutes(db: Db) {
  const r = Router();

  /**
   * Release products to a company: adds each to Released Products as Draft,
   * skipping products already released to that company.
   * Body: { ids: ["P-010010", ...], company?: "AE01" }
   */
  r.post('/products/release', async (req, res) => {
    if (!canChangePage(req.user!.roleKey, MODULE, 'released-products')) throw forbidden();
    const ids = req.body?.ids;
    const company = String(req.body?.company ?? 'AE01').toUpperCase();
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) throw badRequest('Send { "ids": ["P-..."] } with at least one product number.');
    const released = findPage(MODULE, 'released-products').def;
    const allowed = released.columns.find((c) => c.key === 'company')?.options ?? [];
    const { rows: co } = await db.query('SELECT 1 FROM company WHERE id = $1', [company]);
    if (!co.length || (allowed.length && !allowed.includes(company))) {
      throw badRequest(`Products can be released to ${allowed.join(', ')}.`);
    }

    const out = await tx(db, async (c) => {
      const { rows: products } = await c.query<RecordRow>(
        `SELECT record_id, data, version, updated_at FROM record WHERE module_id = $1 AND page_id = 'products' AND record_id = ANY($2) ORDER BY record_id`, [MODULE, ids]);
      // Lock the company's released list so two people releasing at once can't duplicate a product.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`release:${company}`]);
      const { rows: existing } = await c.query<{ name: string }>(
        `SELECT data ->> 'name' AS name FROM record WHERE module_id = $1 AND page_id = 'released-products' AND data ->> 'company' = $2`, [MODULE, company]);
      const have = new Set(existing.map((x) => x.name));
      const created = [];
      for (const p of products) {
        const name = String(p.data.name ?? '');
        if (have.has(name)) continue;
        created.push(await insertRecord(c, req.user!.id, MODULE, released, {
          name, company, category: p.data.category ?? '', type: p.data.type ?? 'Item', unit: 'pcs', price: 0, status: 'Draft',
        }));
        have.add(name);
      }
      await audit(c, req.user!.id, 'release', { moduleId: MODULE, pageId: 'products', detail: { company, products: products.map((p) => p.record_id), released: created.map((x) => x._id) } });
      return { released: created.length, skipped: products.length - created.length, notFound: ids.length - products.length, rows: created };
    });
    res.json(out);
  });

  return r;
}
