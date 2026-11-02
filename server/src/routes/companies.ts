import { Router } from 'express';
import { TODAY } from '../../../src/app/core/registry';
import { type CompanyDetail, blankCompany, companyErrors } from '../../../src/app/core/company-data';
import { canChangePage } from '../../../src/app/core/permission-rules';
import { audit } from '../auth';
import { type Db, type Tx, tx } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';

const MODULE = 'system-administration';
const PAGE = 'companies';
const IMAGE_LIMITS = { logo: 300 * 1024, banner: 1024 * 1024 } as const;
type Kind = keyof typeof IMAGE_LIMITS;
const DATA_URL = /^data:(image\/(?:png|jpeg|svg\+xml|webp));base64,([A-Za-z0-9+/=\s]+)$/;

interface CompanyRow { id: string; detail: CompanyDetail; version: number; updated_at: Date }
interface AssetRow { kind: Kind; mime_type: string; bytes: Buffer }

/** Fills missing fields from a blank company and checks the company rules shared with the app. */
function cleanCompany(input: unknown): CompanyDetail {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Send the company as a JSON object.');
  const base = blankCompany();
  const src = input as Partial<CompanyDetail>;
  const d = { ...base } as unknown as Record<string, unknown>;
  for (const k of Object.keys(base) as (keyof CompanyDetail)[]) {
    const v = src[k];
    if (v === undefined || v === null) continue;
    const want = base[k];
    if (Array.isArray(want)) { if (!Array.isArray(v)) throw badRequest(`${k} must be a list.`); d[k] = v; }
    else if (typeof want === 'object') { if (typeof v !== 'object') throw badRequest(`${k} must be an object.`); d[k] = { ...want, ...(v as object) }; }
    else d[k] = typeof v === 'string' ? v.trim() : String(v);
  }
  const c = d as unknown as CompanyDetail;
  c.id = c.id.toUpperCase();
  const errors = companyErrors(c, TODAY);
  if (Object.keys(errors).length) {
    const first = Object.values(errors)[0];
    throw badRequest(Object.keys(errors).length === 1 ? first : `Fix ${Object.keys(errors).length} fields: ${first}`, { fields: errors });
  }
  return c;
}

/** Splits images out of the details: each is a data URL to store, '' to remove, or a stored-image URL to keep. */
function takeImages(c: CompanyDetail): Partial<Record<Kind, { mime: string; bytes: Buffer } | null>> {
  const out: Partial<Record<Kind, { mime: string; bytes: Buffer } | null>> = {};
  for (const kind of ['logo', 'banner'] as Kind[]) {
    const v = c.branding[kind] ?? '';
    c.branding[kind] = '';
    if (!v) { out[kind] = null; continue; }
    const m = DATA_URL.exec(v);
    if (!m) continue; // unchanged image (sent back as returned) or not an image: keep what is stored
    const bytes = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
    if (bytes.length > IMAGE_LIMITS[kind]) throw badRequest(`The ${kind} must be ${kind === 'logo' ? '300 KB' : '1 MB'} or smaller.`, { fields: { [kind]: 'Too large.' } });
    out[kind] = { mime: m[1], bytes };
  }
  return out;
}

async function saveImages(c: Tx, id: string, userId: string, images: ReturnType<typeof takeImages>) {
  for (const [kind, img] of Object.entries(images) as [Kind, { mime: string; bytes: Buffer } | null][]) {
    if (img === null) await c.query('DELETE FROM company_asset WHERE company_id = $1 AND kind = $2', [id, kind]);
    else await c.query(
      `INSERT INTO company_asset (company_id, kind, mime_type, bytes, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (company_id, kind) DO UPDATE SET mime_type = EXCLUDED.mime_type, bytes = EXCLUDED.bytes, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [id, kind, img.mime, img.bytes, userId]);
  }
}

/** Keeps the Company list row (shared with the records API) in step with the details. */
async function syncListRow(c: Tx, d: CompanyDetail, userId: string) {
  const city = d.addresses.find((a) => a.purpose === 'Legal')?.city ?? d.addresses.find((a) => a.primary)?.city ?? '';
  const data = { name: d.name, country: d.country, currency: d.currency, trn: d.trn, city, status: d.status };
  await c.query(
    `INSERT INTO record (module_id, page_id, record_id, data, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT (module_id, page_id, record_id) DO UPDATE SET data = EXCLUDED.data, version = record.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [MODULE, PAGE, d.id, JSON.stringify(data), userId]);
}

async function readCompany(db: Db | Tx, id: string) {
  const { rows } = await db.query<CompanyRow>('SELECT id, detail, version, updated_at FROM company WHERE id = $1', [id.toUpperCase()]);
  if (!rows[0]) return null;
  const { rows: assets } = await db.query<AssetRow>('SELECT kind, mime_type, bytes FROM company_asset WHERE company_id = $1', [rows[0].id]);
  const d = rows[0].detail;
  for (const a of assets) d.branding[a.kind] = `data:${a.mime_type};base64,${a.bytes.toString('base64')}`;
  return { ...d, _version: rows[0].version, _updatedAt: rows[0].updated_at };
}

export function companyRoutes(db: Db) {
  const r = Router();
  const mustChange = (role: Parameters<typeof canChangePage>[0]) => { if (!canChangePage(role, MODULE, PAGE)) throw forbidden(); };

  r.get('/companies', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT c.id, c.name, c.country, c.currency, c.status, c.parent_id AS parent,
              EXISTS (SELECT 1 FROM company_asset a WHERE a.company_id = c.id AND a.kind = 'logo') AS "hasLogo"
       FROM company c ORDER BY c.id`);
    res.json({ rows });
  });

  r.get('/companies/:id', async (req, res) => {
    const c = await readCompany(db, req.params.id);
    if (!c) throw notFound('That company does not exist.');
    res.json(c);
  });

  /** The stored logo or banner as an image. */
  r.get('/companies/:id/:kind', async (req, res) => {
    if (req.params.kind !== 'logo' && req.params.kind !== 'banner') throw notFound();
    const { rows } = await db.query<AssetRow & { updated_at: Date }>('SELECT kind, mime_type, bytes, updated_at FROM company_asset WHERE company_id = $1 AND kind = $2', [req.params.id.toUpperCase(), req.params.kind]);
    if (!rows[0]) throw notFound(`This company has no ${req.params.kind}.`);
    res.set({ 'Content-Type': rows[0].mime_type, 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Last-Modified': rows[0].updated_at.toUTCString() });
    res.send(rows[0].bytes);
  });

  r.post('/companies', async (req, res) => {
    mustChange(req.user!.roleKey);
    const d = cleanCompany(req.body);
    const images = takeImages(d);
    await tx(db, async (c) => {
      const exists = await c.query('SELECT 1 FROM company WHERE id = $1', [d.id]);
      if (exists.rowCount) throw conflict(`Company ${d.id} already exists.`, { fields: { id: `Company ${d.id} already exists.` } });
      await c.query(
        'INSERT INTO company (id, name, country, currency, status, parent_id, detail, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)',
        [d.id, d.name, d.country, d.currency, d.status, d.parent || null, JSON.stringify(d), req.user!.id]);
      await saveImages(c, d.id, req.user!.id, images);
      await syncListRow(c, d, req.user!.id);
      await audit(c, req.user!.id, 'create', { moduleId: MODULE, pageId: PAGE, recordId: d.id });
    });
    res.status(201).json(await readCompany(db, d.id));
  });

  /** Update. Send `_version` from the loaded company to be told (409) if someone else saved it first. */
  r.put('/companies/:id', async (req, res) => {
    mustChange(req.user!.roleKey);
    const id = req.params.id.toUpperCase();
    const d = cleanCompany({ ...req.body, id });
    const images = takeImages(d);
    await tx(db, async (c) => {
      const cur = await c.query<CompanyRow>('SELECT id, version FROM company WHERE id = $1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw notFound('That company does not exist.');
      if (req.body?._version !== undefined && Number(req.body._version) !== cur.rows[0].version) {
        throw conflict('Someone else saved this company after you opened it. Reload to see their changes.');
      }
      await c.query(
        `UPDATE company SET name = $2, country = $3, currency = $4, status = $5, parent_id = $6, detail = $7, version = version + 1, updated_at = now(), updated_by = $8 WHERE id = $1`,
        [id, d.name, d.country, d.currency, d.status, d.parent && d.parent !== id ? d.parent : null, JSON.stringify(d), req.user!.id]);
      await saveImages(c, id, req.user!.id, images);
      await syncListRow(c, d, req.user!.id);
      await audit(c, req.user!.id, 'update', { moduleId: MODULE, pageId: PAGE, recordId: id });
    });
    res.json(await readCompany(db, id));
  });

  r.delete('/companies/:id', async (req, res) => {
    mustChange(req.user!.roleKey);
    const id = req.params.id.toUpperCase();
    await tx(db, async (c) => {
      const { rowCount } = await c.query('DELETE FROM company WHERE id = $1', [id]);
      if (!rowCount) throw notFound('That company does not exist.');
      await c.query('DELETE FROM record WHERE module_id = $1 AND page_id = $2 AND record_id = $3', [MODULE, PAGE, id]);
      await audit(c, req.user!.id, 'delete', { moduleId: MODULE, pageId: PAGE, recordId: id });
    });
    res.status(204).end();
  });

  return r;
}
