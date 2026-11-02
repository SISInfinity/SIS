import { Router } from 'express';
import type { ModuleDef, PageDef } from '../../../src/app/core/models';
import { MODULES, MODULE_MAP } from '../../../src/app/core/registry';
import { canChangePage } from '../../../src/app/core/permission-rules';
import { blankRow } from '../../../src/app/core/sample-data';
import { audit } from '../auth';
import { type Db, type Tx, tx } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { cleanRecord } from '../validate';

type Value = string | number | boolean;
export interface RecordRow { record_id: string; data: Record<string, Value>; version: number; updated_at: Date }

/** A record as the app uses it: its fields, plus `_id` and `_version`. */
export function toRow(def: PageDef, r: RecordRow) {
  return { ...r.data, [def.columns[0].key]: r.record_id, _id: r.record_id, _version: r.version, _updatedAt: r.updated_at };
}

export function findPage(moduleId: string, pageId: string): { mod: ModuleDef; def: PageDef } {
  const mod = MODULE_MAP.get(moduleId);
  const def = mod?.pages.find((p) => p.id === pageId);
  if (!mod || !def) throw notFound('That module or page does not exist.');
  return { mod, def };
}

/** Companies and released products have their own APIs, which keep the list row and the details together. */
const MANAGED_ELSEWHERE = new Map([['system-administration/companies', '/api/companies'], ['product-management/released-products', '/api/released-products']]);

/** The next number for a page, e.g. P-010028. Locks the sequence row so two saves never get the same number. */
export async function nextNumber(c: Tx, moduleId: string, def: PageDef): Promise<string | null> {
  const col = def.columns[0];
  if (col.type !== 'id' || col.gen.k !== 'seq') return null;
  const { rows } = await c.query<{ last_value: number }>(
    `INSERT INTO page_sequence (module_id, page_id, last_value) VALUES ($1, $2, 1)
     ON CONFLICT (module_id, page_id) DO UPDATE SET last_value = page_sequence.last_value + 1
     RETURNING last_value`, [moduleId, def.id]);
  return `${col.gen.prefix}${String(rows[0].last_value).padStart(col.gen.pad ?? 6, '0')}`;
}

export async function insertRecord(c: Tx, userId: string, moduleId: string, def: PageDef, data: Record<string, Value>, givenId?: string) {
  const id = (await nextNumber(c, moduleId, def)) ?? givenId?.trim();
  if (!id) throw badRequest(`${def.columns[0].label} is required.`, { fields: { [def.columns[0].key]: `${def.columns[0].label} is required.` } });
  const { rows } = await c.query<RecordRow>(
    `INSERT INTO record (module_id, page_id, record_id, data, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT DO NOTHING RETURNING record_id, data, version, updated_at`,
    [moduleId, def.id, id, JSON.stringify(data), userId]);
  if (!rows[0]) throw conflict(`${def.noun[0].toUpperCase() + def.noun.slice(1)} ${id} already exists.`);
  await audit(c, userId, 'create', { moduleId, pageId: def.id, recordId: id });
  return toRow(def, rows[0]);
}

function orderBy(def: PageDef, sort?: string, dir?: string): string {
  const desc = dir === 'desc' ? 'DESC' : 'ASC';
  const col = sort ? def.columns.find((c) => c.key === sort) : undefined;
  if (col) {
    if (col.type === 'id') return `record_id ${desc}`;
    // Keys come from the registry, never from the request, so they are safe to place in SQL.
    const key = `'${col.key.replace(/'/g, "''")}'`;
    return ['money', 'number', 'percent'].includes(col.type)
      ? `(data ->> ${key})::numeric ${desc} NULLS LAST, record_id`
      : `data ->> ${key} ${desc} NULLS LAST, record_id`;
  }
  const date = def.columns.find((c) => c.type === 'date' && c.gen.k === 'date');
  if (date && (def.newestFirst ?? def.group === 'Transactions')) return `data ->> '${date.key}' DESC, record_id DESC`;
  return 'record_id ASC';
}

export function recordRoutes(db: Db) {
  const r = Router();
  const canChange = (role: Parameters<typeof canChangePage>[0], m: string, p: string) => {
    if (!canChangePage(role, m, p)) throw forbidden();
    const via = MANAGED_ELSEWHERE.get(`${m}/${p}`);
    if (via) throw badRequest(`Change these records through ${via}.`);
  };

  /** List: ?status=Open&q=text&sort=key&dir=asc|desc&limit=500&offset=0 */
  r.get('/modules/:moduleId/pages/:pageId/records', async (req, res) => {
    const { moduleId, pageId } = req.params;
    const { def } = findPage(moduleId, pageId);
    const limit = Math.min(Math.max(Number(req.query.limit ?? 2000) || 2000, 1), 5000);
    const offset = Math.max(Number(req.query.offset ?? 0) || 0, 0);
    const where = ['module_id = $1', 'page_id = $2'];
    const args: unknown[] = [moduleId, pageId];
    if (typeof req.query.status === 'string' && req.query.status) { args.push(req.query.status); where.push(`status = $${args.length}`); }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      args.push(`%${req.query.q.trim().replace(/[\\%_]/g, (m) => '\\' + m)}%`);
      where.push(`(record_id ILIKE $${args.length} OR data::text ILIKE $${args.length})`);
    }
    const sql = `SELECT record_id, data, version, updated_at, count(*) OVER () AS total FROM record WHERE ${where.join(' AND ')}
                 ORDER BY ${orderBy(def, String(req.query.sort ?? ''), String(req.query.dir ?? ''))} LIMIT ${limit} OFFSET ${offset}`;
    const { rows } = await db.query<RecordRow & { total: number }>(sql, args);
    res.json({ rows: rows.map((x) => toRow(def, x)), total: rows[0]?.total ?? 0 });
  });

  /** A new record's defaults, including the number it is likely to get. */
  r.get('/modules/:moduleId/pages/:pageId/blank', async (req, res) => {
    const { moduleId, pageId } = req.params;
    const { def } = findPage(moduleId, pageId);
    const row = blankRow(def, []);
    const col = def.columns[0];
    if (col.type === 'id' && col.gen.k === 'seq') {
      const { rows } = await db.query<{ last_value: number }>('SELECT last_value FROM page_sequence WHERE module_id = $1 AND page_id = $2', [moduleId, pageId]);
      row[col.key] = `${col.gen.prefix}${String((rows[0]?.last_value ?? 0) + 1).padStart(col.gen.pad ?? 6, '0')}`;
    }
    res.json({ ...row, _id: 'new' });
  });

  r.get('/modules/:moduleId/pages/:pageId/records/:recordId', async (req, res) => {
    const { moduleId, pageId, recordId } = req.params;
    const { def } = findPage(moduleId, pageId);
    const { rows } = await db.query<RecordRow>('SELECT record_id, data, version, updated_at FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = $3', [moduleId, pageId, recordId]);
    if (!rows[0]) throw notFound('That record does not exist. It may have been deleted.');
    res.json(toRow(def, rows[0]));
  });

  r.post('/modules/:moduleId/pages/:pageId/records', async (req, res) => {
    const { moduleId, pageId } = req.params;
    const { def } = findPage(moduleId, pageId);
    canChange(req.user!.roleKey, moduleId, pageId);
    const data = cleanRecord(def, req.body);
    const row = await tx(db, (c) => insertRecord(c, req.user!.id, moduleId, def, data, String(req.body?.[def.columns[0].key] ?? '')));
    res.status(201).json(row);
  });

  /** Update. Send `_version` from the loaded record to be told (409) if someone else saved it first. */
  r.put('/modules/:moduleId/pages/:pageId/records/:recordId', async (req, res) => {
    const { moduleId, pageId, recordId } = req.params;
    const { def } = findPage(moduleId, pageId);
    canChange(req.user!.roleKey, moduleId, pageId);
    const row = await tx(db, async (c) => {
      const cur = await c.query<RecordRow>('SELECT record_id, data, version, updated_at FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = $3 FOR UPDATE', [moduleId, pageId, recordId]);
      if (!cur.rows[0]) throw notFound('That record does not exist. It may have been deleted.');
      const expected = req.body?._version;
      if (expected !== undefined && Number(expected) !== cur.rows[0].version) {
        throw conflict('Someone else saved this record after you opened it. Reload to see their changes.', { current: toRow(def, cur.rows[0]) });
      }
      const data = cleanRecord(def, req.body, cur.rows[0].data);
      const { rows } = await c.query<RecordRow>(
        `UPDATE record SET data = $4, version = version + 1, updated_at = now(), updated_by = $5
         WHERE module_id = $1 AND page_id = $2 AND record_id = $3 RETURNING record_id, data, version, updated_at`,
        [moduleId, pageId, recordId, JSON.stringify(data), req.user!.id]);
      const changed = Object.keys(data).filter((k) => JSON.stringify(data[k]) !== JSON.stringify(cur.rows[0].data[k]));
      await audit(c, req.user!.id, 'update', { moduleId, pageId, recordId, detail: { changed } });
      return toRow(def, rows[0]);
    });
    res.json(row);
  });

  /** Delete one or more: body { ids: [...] }. */
  r.post('/modules/:moduleId/pages/:pageId/records/delete', async (req, res) => {
    const { moduleId, pageId } = req.params;
    findPage(moduleId, pageId);
    canChange(req.user!.roleKey, moduleId, pageId);
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) throw badRequest('Send { "ids": ["..."] } with at least one record number.');
    const deleted = await tx(db, async (c) => {
      const { rows } = await c.query<{ record_id: string }>('DELETE FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = ANY($3) RETURNING record_id', [moduleId, pageId, ids]);
      for (const x of rows) await audit(c, req.user!.id, 'delete', { moduleId, pageId, recordId: x.record_id });
      return rows.map((x) => x.record_id);
    });
    res.json({ deleted: deleted.length, ids: deleted });
  });

  /**
   * Undo a delete: puts records back under their original numbers.
   * Body: { rows: [{ id: "P-010010", ...fields }] }. A number that is in use again is refused (409).
   */
  r.post('/modules/:moduleId/pages/:pageId/records/restore', async (req, res) => {
    const { moduleId, pageId } = req.params;
    const { def } = findPage(moduleId, pageId);
    canChange(req.user!.roleKey, moduleId, pageId);
    const list = req.body?.rows;
    if (!Array.isArray(list) || !list.length || list.length > 500) throw badRequest('Send { "rows": [...] } with 1 to 500 records.');
    const idKey = def.columns[0].key;
    const restored = await tx(db, async (c) => {
      const out = [];
      for (const raw of list) {
        const id = String(raw?.[idKey] ?? raw?._id ?? '').trim();
        if (!id) throw badRequest(`Each record needs its ${def.columns[0].label}.`);
        const { rows: seen } = await c.query(`SELECT 1 FROM audit_log WHERE action = 'delete' AND module_id = $1 AND page_id = $2 AND record_id = $3 LIMIT 1`, [moduleId, pageId, id]);
        if (!seen.length) throw badRequest(`${id} was not deleted, so it can't be restored.`);
        const data = cleanRecord(def, raw);
        const { rows } = await c.query<RecordRow>(
          `INSERT INTO record (module_id, page_id, record_id, data, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5)
           ON CONFLICT DO NOTHING RETURNING record_id, data, version, updated_at`, [moduleId, pageId, id, JSON.stringify(data), req.user!.id]);
        if (!rows[0]) throw conflict(`${id} is in use again, so it can't be restored.`);
        await audit(c, req.user!.id, 'restore', { moduleId, pageId, recordId: id });
        out.push(toRow(def, rows[0]));
      }
      return out;
    });
    res.status(201).json({ rows: restored });
  });

  r.delete('/modules/:moduleId/pages/:pageId/records/:recordId', async (req, res) => {
    const { moduleId, pageId, recordId } = req.params;
    findPage(moduleId, pageId);
    canChange(req.user!.roleKey, moduleId, pageId);
    const n = await tx(db, async (c) => {
      const { rowCount } = await c.query('DELETE FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = $3', [moduleId, pageId, recordId]);
      if (rowCount) await audit(c, req.user!.id, 'delete', { moduleId, pageId, recordId });
      return rowCount ?? 0;
    });
    if (!n) throw notFound('That record does not exist. It may have been deleted.');
    res.status(204).end();
  });

  /** Search numbers and names across every page: ?q=helmet&limit=8 */
  r.get('/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const limit = Math.min(Number(req.query.limit ?? 8) || 8, 50);
    if (q.length < 2) { res.json({ hits: [] }); return; }
    const titles = MODULES.flatMap((m) => m.pages.map((p) => [m.id, p.id, p.titleKey]));
    const values = titles.map((_, i) => `($${i * 3 + 2}, $${i * 3 + 3}, $${i * 3 + 4})`).join(', ');
    const { rows } = await db.query<{ module_id: string; page_id: string; record_id: string; title: string }>(
      `WITH t(module_id, page_id, title_key) AS (VALUES ${values}),
       hits AS (
         SELECT r.module_id, r.page_id, r.record_id, r.data ->> t.title_key AS title,
                row_number() OVER (PARTITION BY r.module_id, r.page_id ORDER BY r.record_id) AS n
         FROM record r JOIN t USING (module_id, page_id)
         WHERE r.record_id ILIKE $1 OR r.data ->> t.title_key ILIKE $1)
       SELECT module_id, page_id, record_id, title FROM hits WHERE n <= 3 LIMIT ${limit}`,
      [`%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`, ...titles.flat()]);
    res.json({
      hits: rows.map((x) => {
        const { mod, def } = findPage(x.module_id, x.page_id);
        return { moduleId: mod.id, pageId: def.id, id: x.record_id, code: x.record_id, title: x.title ?? '', pageName: def.name, moduleName: mod.name };
      }),
    });
  });

  return r;
}
