/**
 * End-to-end API tests against a real PostgreSQL database.
 *   TEST_DATABASE_URL=postgres://... npm test
 * The test database is wiped and re-seeded at the start. Never point it at real data.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DB_URL = process.env.TEST_DATABASE_URL;
if (!DB_URL) throw new Error('Set TEST_DATABASE_URL to an empty database the tests may wipe.');

// A stand-in for the OpenAI API, so AI answers can be tested without a key or network.
let lastAiRequest: { model?: string; messages?: { role: string; content: string }[] } = {};
const fakeOpenAi = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    lastAiRequest = JSON.parse(body || '{}');
    const answer = {
      text: 'You have 12 draft BOMs awaiting approval.',
      metrics: [{ label: 'Draft BOMs', value: '12' }],
      bullets: ['Most are for finished goods.'],
      links: [
        { label: 'Review drafts', moduleId: 'product-management', pageId: 'bom-mapping', status: 'Draft' },
        { label: 'Broken link', moduleId: 'nowhere', pageId: 'nothing', status: '' },
      ],
    };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      id: 'cmpl-test', object: 'chat.completion', created: 0, model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer) } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }));
  });
});

let api: Server;
let base = '';
let db: pg.Pool;

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const signIn = async (username: string, password: string) => (await call('POST', '/api/auth/login', { body: { username, password } })).body.token as string;

before(async () => {
  await new Promise<void>((r) => fakeOpenAi.listen(0, r));
  Object.assign(process.env, {
    DATABASE_URL: DB_URL, JWT_SECRET: 'test-secret', OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'test-model',
    OPENAI_BASE_URL: `http://127.0.0.1:${(fakeOpenAi.address() as AddressInfo).port}/v1`,
  });
  // Fresh schema and seed.
  const sql = (f: string) => readFileSync(fileURLToPath(new URL(`../db/${f}`, import.meta.url)), 'utf8');
  const c = new pg.Client({ connectionString: DB_URL });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await c.query(sql('schema.sql'));
  await c.query(sql('seed.sql'));
  await c.end();

  const { createApp } = await import('../src/app');
  const { createPool } = await import('../src/db');
  db = createPool(DB_URL);
  api = createApp(db).listen(0);
  await new Promise((r) => api.once('listening', r));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((r) => api.close(r));
  await db.end();
  fakeOpenAi.close();
});

describe('sign-in', () => {
  it('needs a token for data', async () => {
    assert.equal((await call('GET', '/api/modules/product-management/pages/products/records')).status, 401);
    assert.equal((await call('GET', '/api/auth/me', { token: 'garbage' })).status, 401);
  });

  it('signs in Admin (any username case) and returns the user', async () => {
    const r = await call('POST', '/api/auth/login', { body: { username: 'Admin', password: 'admin123' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.roleKey, 'admin');
    assert.equal(r.body.user.name, 'Admin');
    const me = await call('GET', '/api/auth/me', { token: r.body.token });
    assert.equal(me.body.user.id, 'u-admin');
  });

  it('counts down wrong passwords, then locks for 30 seconds, even for the right password', async () => {
    const wrong = () => call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'nope' } });
    const first = await wrong();
    assert.equal(first.status, 401);
    assert.equal(first.body.attemptsLeft, 4);
    for (let i = 0; i < 3; i++) await wrong();
    const locked = await wrong();
    assert.equal(locked.status, 423);
    assert.equal(locked.body.retryIn, 30);
    const right = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'Super@123' } });
    assert.equal(right.status, 423);
    await db.query("UPDATE app_user SET locked_until = NULL WHERE id = 'u-superadmin'");
  });

  it('does not reveal whether a username exists', async () => {
    const r = await call('POST', '/api/auth/login', { body: { username: 'nobody', password: 'x' } });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'The username or password is incorrect.');
  });
});

describe('records', () => {
  let admin = '';
  before(async () => { admin = await signIn('admin', 'admin123'); });

  it('lists a page with a status filter and total', async () => {
    const r = await call('GET', '/api/modules/product-management/pages/products/records', { token: admin });
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 18);
    assert.equal(r.body.rows[0]._id, 'P-010010');
    const active = await call('GET', '/api/modules/product-management/pages/products/records?status=Active', { token: admin });
    assert.ok(active.body.rows.every((x: any) => x.status === 'Active'));
  });

  it('creates with the next number and validates against the page definition', async () => {
    const missing = await call('POST', '/api/modules/product-management/pages/products/records', { token: admin, body: { type: 'Item' } });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.fields.name, 'Product name is required.');
    const badOption = await call('POST', '/api/modules/product-management/pages/products/records', { token: admin, body: { name: 'X', type: 'Gadget' } });
    assert.equal(badOption.status, 400);
    assert.match(badOption.body.fields.type, /must be one of/);

    const created = await call('POST', '/api/modules/product-management/pages/products/records', {
      token: admin, body: { id: 'HACK-1', name: 'Safety goggles', type: 'Item', subtype: 'Product', status: 'Draft', unknownField: 'dropped' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.id, 'P-010028');
    assert.equal(created.body.unknownField, undefined);
    const blank = await call('GET', '/api/modules/product-management/pages/products/blank', { token: admin });
    assert.equal(blank.body.id, 'P-010029');
  });

  it('updates with optimistic concurrency', async () => {
    const r = await call('GET', '/api/modules/product-management/pages/products/records/P-010028', { token: admin });
    const v = r.body._version;
    const ok = await call('PUT', '/api/modules/product-management/pages/products/records/P-010028', { token: admin, body: { ...r.body, name: 'Safety goggles, clear', _version: v } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body._version, v + 1);
    const stale = await call('PUT', '/api/modules/product-management/pages/products/records/P-010028', { token: admin, body: { ...r.body, name: 'Old', _version: v } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.current.name, 'Safety goggles, clear');
  });

  it('coerces and checks numbers', async () => {
    const r = await call('GET', '/api/modules/product-management/pages/released-products/records?limit=1', { token: admin });
    const row = r.body.rows[0];
    const neg = await call('PUT', `/api/modules/product-management/pages/released-products/records/${row._id}`, { token: admin, body: { price: -5 } });
    assert.equal(neg.status, 400);
    const ok = await call('PUT', `/api/modules/product-management/pages/released-products/records/${row._id}`, { token: admin, body: { price: '12.345' } });
    assert.equal(ok.body.price, 12.35);
  });

  it('deletes and reports missing records', async () => {
    const d = await call('POST', '/api/modules/product-management/pages/products/records/delete', { token: admin, body: { ids: ['P-010028', 'P-999999'] } });
    assert.deepEqual(d.body, { deleted: 1, ids: ['P-010028'] });
    assert.equal((await call('GET', '/api/modules/product-management/pages/products/records/P-010028', { token: admin })).status, 404);
  });

  it('restores deleted records under their own numbers, once', async () => {
    const one = await call('GET', '/api/modules/product-management/pages/products/records/P-010015', { token: admin });
    await call('DELETE', '/api/modules/product-management/pages/products/records/P-010015', { token: admin });
    const back = await call('POST', '/api/modules/product-management/pages/products/records/restore', { token: admin, body: { rows: [one.body] } });
    assert.equal(back.status, 201);
    assert.equal(back.body.rows[0]._id, 'P-010015');
    assert.equal((await call('POST', '/api/modules/product-management/pages/products/records/restore', { token: admin, body: { rows: [one.body] } })).status, 409);
    const never = await call('POST', '/api/modules/product-management/pages/products/records/restore', { token: admin, body: { rows: [{ ...one.body, id: 'P-777777' }] } });
    assert.equal(never.status, 400);
  });

  it('searches across pages', async () => {
    const r = await call('GET', '/api/search?q=helmet', { token: admin });
    assert.ok(r.body.hits.length > 0);
    assert.ok(r.body.hits.every((h: any) => /helmet/i.test(h.title) || /helmet/i.test(h.code)));
  });

  it('returns 404 for unknown pages', async () => {
    assert.equal((await call('GET', '/api/modules/nope/pages/nope/records', { token: admin })).status, 404);
  });
});

describe('roles', () => {
  it('lets Admin read but not change system-wide settings', async () => {
    const admin = await signIn('admin', 'admin123');
    assert.equal((await call('GET', '/api/modules/system-administration/pages/features/records', { token: admin })).status, 200);
    const r = await call('POST', '/api/modules/system-administration/pages/features/records', { token: admin, body: { name: 'Infinity AI insights' } });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'Only a Super Admin can make changes here.');
    assert.equal((await call('PUT', '/api/companies/AE01', { token: admin, body: {} })).status, 403);
  });

  it('lets Super Admin change them', async () => {
    const sa = await signIn('superadmin', 'Super@123');
    const list = await call('GET', '/api/modules/system-administration/pages/features/records?limit=1', { token: sa });
    const row = list.body.rows[0];
    const r = await call('PUT', `/api/modules/system-administration/pages/features/records/${row._id}`, { token: sa, body: { status: 'Enabled' } });
    assert.equal(r.status, 200);
  });
});

describe('companies', () => {
  let sa = '';
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  before(async () => { sa = await signIn('superadmin', 'Super@123'); });

  it('reads details and the list', async () => {
    const r = await call('GET', '/api/companies/ae01', { token: sa });
    assert.equal(r.body.id, 'AE01');
    assert.ok(r.body.addresses.length > 0);
    const list = await call('GET', '/api/companies', { token: sa });
    assert.equal(list.body.rows.length, 6);
  });

  it('applies the company rules', async () => {
    const r = await call('GET', '/api/companies/AE01', { token: sa });
    const bad = await call('PUT', '/api/companies/AE01', { token: sa, body: { ...r.body, trn: '123' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.fields.trn, 'Tax registration numbers have 15 digits.');
    const dup = await call('POST', '/api/companies', { token: sa, body: { ...r.body } });
    assert.equal(dup.status, 409);
  });

  it('stores logo and banner per company and keeps the list row in step', async () => {
    const r = await call('GET', '/api/companies/AE02', { token: sa });
    const saved = await call('PUT', '/api/companies/AE02', { token: sa, body: { ...r.body, name: 'SIS Industrial Services FZE (Jebel Ali)', branding: { ...r.body.branding, logo: PNG, banner: PNG } } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.branding.logo, PNG);
    // Sending the stored image back unchanged keeps it; '' removes it.
    const again = await call('PUT', '/api/companies/AE02', { token: sa, body: { ...saved.body, branding: { ...saved.body.branding, banner: '' } } });
    assert.equal(again.body.branding.logo, PNG);
    assert.equal(again.body.branding.banner, '');
    const img = await fetch(`${base}/api/companies/AE02/logo`, { headers: { authorization: `Bearer ${sa}` } });
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal((await call('GET', '/api/companies/AE03/logo', { token: sa })).status, 404);
    const row = await call('GET', '/api/modules/system-administration/pages/companies/records/AE02', { token: sa });
    assert.equal(row.body.name, 'SIS Industrial Services FZE (Jebel Ali)');
    // Other companies are untouched.
    assert.equal((await call('GET', '/api/companies/AE01', { token: sa })).body.branding.logo, '');
  });

  it('rejects oversized images', async () => {
    const r = await call('GET', '/api/companies/AE01', { token: sa });
    const big = 'data:image/png;base64,' + Buffer.alloc(310 * 1024).toString('base64');
    const res = await call('PUT', '/api/companies/AE01', { token: sa, body: { ...r.body, branding: { ...r.body.branding, logo: big } } });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'The logo must be 300 KB or smaller.');
  });

  it('creates a new company with only the required fields', async () => {
    const res = await call('POST', '/api/companies', { token: sa, body: { id: 'kw01', name: 'SIS Kuwait', companyType: 'With limited liability (WLL)', country: 'Kuwait', status: 'Inactive', vatGroup: 'Not registered' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.id, 'KW01');
    assert.equal((await call('GET', '/api/companies', { token: sa })).body.rows.length, 7);
  });

  it('routes company list writes through /api/companies', async () => {
    const r = await call('POST', '/api/modules/system-administration/pages/companies/records', { token: sa, body: { name: 'X' } });
    assert.equal(r.status, 400);
  });
});

describe('release products', () => {
  it('releases once and skips products already released', async () => {
    const admin = await signIn('admin', 'admin123');
    await db.query(`DELETE FROM record WHERE page_id = 'released-products' AND data ->> 'company' = 'OM01'`);
    const first = await call('POST', '/api/products/release', { token: admin, body: { ids: ['P-010011', 'P-010012'], company: 'OM01' } });
    assert.equal(first.status, 200);
    assert.equal(first.body.released, 2);
    assert.equal(first.body.rows[0].status, 'Draft');
    assert.equal(first.body.rows[0].company, 'OM01');
    const second = await call('POST', '/api/products/release', { token: admin, body: { ids: ['P-010011'], company: 'OM01' } });
    assert.deepEqual([second.body.released, second.body.skipped], [0, 1]);
    assert.equal((await call('POST', '/api/products/release', { token: admin, body: { ids: ['P-010011'], company: 'ZZ99' } })).status, 400);
    assert.equal((await call('POST', '/api/products/release', { token: admin, body: { ids: ['P-010011'], company: 'KW01' } })).status, 400);
  });
});

describe('preferences', () => {
  it('stores per-user preferences', async () => {
    const admin = await signIn('admin', 'admin123');
    const sa = await signIn('superadmin', 'Super@123');
    assert.equal((await call('PUT', '/api/me/preferences/favorites', { token: admin, body: { value: [{ key: 'page:a/b' }] } })).status, 204);
    assert.deepEqual((await call('GET', '/api/me/preferences', { token: admin })).body.favorites, [{ key: 'page:a/b' }]);
    assert.equal((await call('GET', '/api/me/preferences', { token: sa })).body.favorites, undefined);
    assert.equal((await call('PUT', '/api/me/preferences/bad key', { token: admin, body: { value: 1 } })).status, 400);
  });
});

describe('Infinity AI', () => {
  it('answers from database figures and keeps only links to real pages', async () => {
    const admin = await signIn('admin', 'admin123');
    const r = await call('POST', '/api/ai/ask', { token: admin, body: { question: 'Which BOMs need approval? Check P-010010 too.', moduleId: 'product-management' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.text, 'You have 12 draft BOMs awaiting approval.');
    assert.deepEqual(r.body.links, [{ label: 'Review drafts', route: ['/m', 'product-management', 'bom-mapping'], query: { status: 'Draft' } }]);
    assert.equal(lastAiRequest.model, 'test-model');
    const prompt = lastAiRequest.messages!.at(-1)!.content;
    assert.match(prompt, /"pageId":"bom-mapping"/);
    assert.match(prompt, /"id":"P-010010"/);
    const { rows } = await db.query('SELECT ok, prompt_tokens FROM ai_request ORDER BY id DESC LIMIT 1');
    assert.deepEqual(rows[0], { ok: true, prompt_tokens: 100 });
  });

  it('rejects empty questions', async () => {
    const admin = await signIn('admin', 'admin123');
    assert.equal((await call('POST', '/api/ai/ask', { token: admin, body: { question: ' ' } })).status, 400);
  });
});

describe('password change', () => {
  it('changes the password and ends earlier sessions', async () => {
    const old = await signIn('admin', 'admin123');
    await new Promise((r) => setTimeout(r, 1100)); // tokens carry whole seconds
    const short = await call('POST', '/api/auth/password', { token: old, body: { currentPassword: 'admin123', newPassword: 'short' } });
    assert.equal(short.status, 400);
    assert.equal((await call('POST', '/api/auth/password', { token: old, body: { currentPassword: 'admin123', newPassword: 'NewPass#2026' } })).status, 204);
    assert.equal((await call('GET', '/api/auth/me', { token: old })).status, 401);
    assert.ok(await signIn('admin', 'NewPass#2026'));
  });
});
