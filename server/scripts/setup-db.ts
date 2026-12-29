/**
 * Creates the tables and loads the sample data into DATABASE_URL.
 *   npm run db:setup          on an empty database
 *   npm run db:reset          drops every Infinity table first (deletes all data)
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Set DATABASE_URL first (see .env.example).'); process.exit(1); }
const file = (name: string) => readFileSync(fileURLToPath(new URL(`../db/${name}`, import.meta.url)), 'utf8');
// The typed views depend on these tables, so they are dropped with them (CASCADE).
const TABLES = ['ai_request', 'audit_log', 'product_image', 'product_vendor', 'product_variant_company', 'product_variant', 'variant_dim_value', 'product_pack_level', 'product_uom_conv', 'product_cert', 'product_doc', 'product_attribute', 'product_site', 'product_company', 'product', 'dg_code', 'hs_code', 'item_category', 'uom', 'lookup', 'company_asset', 'company', 'record', 'page_sequence', 'page', 'module', 'user_preference', 'app_user'];

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows } = await client.query(`SELECT to_regclass('public.app_user') IS NOT NULL AS exists`);
  if (rows[0].exists) {
    if (!process.argv.includes('--reset')) {
      console.log('The Infinity tables already exist. Run `npm run db:reset` to drop them and start again (this deletes all data).');
      process.exit(0);
    }
    await client.query(`DROP TABLE IF EXISTS ${TABLES.join(', ')} CASCADE`);
    console.log('Dropped existing tables.');
  }
  await client.query(file('schema.sql'));
  await client.query(file('seed.sql'));
  await client.query(file('views.sql')); // typed views (pages.<module>__<page>) for reporting and SQL tools
  const { rows: c } = await client.query('SELECT (SELECT count(*) FROM record)::int AS records, (SELECT count(*) FROM company)::int AS companies');
  console.log(`Database ready: ${c[0].records} records, ${c[0].companies} companies. Sign in as admin / admin123 or superadmin / Super@123, then change both passwords.`);
} finally {
  await client.end();
}
