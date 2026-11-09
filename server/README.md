# SIS Infinity API

Node.js (Express 5, TypeScript) and PostgreSQL. It serves the Infinity app: sign-in and roles, records for all 20 modules, companies with logos and banners, releasing products, per-user preferences, search, and Infinity AI through the OpenAI API.

The API shares its rules with the app: page and field definitions (`src/app/core/registry.ts`), company rules (`company-data.ts`) and the Super Admin rule (`permission-rules.ts`) are the same files, so the app's checks and the server's checks can't drift apart.

## Set up

Needs Node.js 20.19+ and PostgreSQL 14+.

```bash
cd server
npm install
cp .env.example .env              # then set DATABASE_URL, JWT_SECRET and (for AI) OPENAI_API_KEY
createdb infinity                  # or create the database another way
npm run db:setup                   # creates the tables and loads the sample data
npm run dev                        # http://localhost:3000/api
```

In another terminal, run the app from the project root with `npm start`; it forwards `/api` to port 3000. Sign in as **admin / admin123** or **superadmin / Super@123**, then change both passwords (`POST /api/auth/password`).

For production: `npm run build && NODE_ENV=production npm start`. Set `STATIC_DIR=../dist/infinity/browser` to serve the built app from the same server, or host the app elsewhere and list its address in `CORS_ORIGIN`.

## Database files

| File | What it holds |
|---|---|
| `db/schema.sql` | Tables, keys, checks and indexes |
| `db/seed.sql` | Sample data: 2 users, 20 modules, 117 pages, 6,502 records, 6 companies, product master lists and 22 released products (35 company releases). Regenerate with `npm run db:seed-file` after changing the registry |
| `db/views.sql` | One typed view per page (117), schema `pages`, e.g. `pages.product_management__bom_mapping`: the JSONB rows of every list page as ordinary columns (numbers, dates and yes/no typed), plus Released Products (`product` + `product_company`) and Company. Regenerate with `npm run db:views-file` |
| `db/infinity-full-schema.sql` | The whole database structure in one script: `schema.sql` followed by `views.sql`. Run on an empty database: `psql "$DATABASE_URL" -f db/infinity-full-schema.sql` |

Tables:

| Table | Purpose |
|---|---|
| `app_user` | Users, roles (`admin`, `superadmin`), bcrypt password hashes, failed-sign-in lockout |
| `user_preference` | Favorites, recent pages and selected workspaces per user |
| `module`, `page` | The app's modules and pages; `page.is_major` marks Super Admin-only pages |
| `page_sequence` | Next record number per page (P-010028 ...) |
| `record` | Every list page's rows as JSONB, with version for concurrent edits |
| `company`, `company_asset` | Companies (details as JSONB) and their logo and banner images |
| `product` | Released products' global base details (one row per product; `product_id` is an identity key, never shown or re-used) |
| `product_company` | Per company the product is released to: price, tax, stock, sales, purchasing, planning, production and costing |
| `product_attribute`, `product_cert`, `product_uom_conv`, `product_pack_level`, `variant_dim_value`, `product_variant`, `product_variant_company`, `product_vendor`, `product_doc`, `product_image` | Child grids, the image and versioned attachments |
| `lookup`, `uom`, `item_category`, `hs_code`, `dg_code` | Master lists behind the product lookups; `item_category.last_number` is the number sequence per category |
| `audit_log` | Sign-ins, creates, updates, deletes, restores, releases, workflow steps, images and attachments |
| `ai_request` | Infinity AI usage (tokens per request; questions aren't stored) |

`npm run db:reset` drops every Infinity table and reloads the sample data. It deletes all data.

## Endpoints

All under `/api`. Everything except sign-in and health needs `Authorization: Bearer <token>`. Errors are JSON `{ "error": "message", "fields": { "name": "Product name is required." } }`.

| Method and path | Does |
|---|---|
| `POST /auth/login` | `{ username, password, remember }` → `{ token, expiresAt, user }`. 401 with `attemptsLeft`; 423 with `retryIn` after 5 failures (30 s lock) |
| `GET /auth/me` · `POST /auth/logout` | Current user · end session |
| `POST /auth/password` | `{ currentPassword, newPassword }` (8+ characters). Ends earlier sessions |
| `GET /me/preferences` · `PUT /me/preferences/:key` | Read all · save one (`{ value }`) |
| `GET /modules/:m/pages/:p/records` | List. `?status=&q=&sort=&dir=&limit=&offset=` → `{ rows, total }` |
| `GET /modules/:m/pages/:p/blank` | New record defaults, with the number it will likely get |
| `GET /modules/:m/pages/:p/records/:id` | One record (with `_version`) |
| `POST /modules/:m/pages/:p/records` | Create. The server assigns the number and validates against the page's fields |
| `PUT /modules/:m/pages/:p/records/:id` | Update. Send `_version` to get 409 if someone else saved first |
| `POST /modules/:m/pages/:p/records/delete` | `{ ids: [...] }` |
| `POST /modules/:m/pages/:p/records/restore` | Undo a delete: `{ rows: [...] }` keeps the original numbers |
| `DELETE /modules/:m/pages/:p/records/:id` | Delete one |
| `GET /search?q=` | Numbers and names across all pages |
| `GET /companies` · `GET /companies/:id` | List · details (logo and banner as data URLs) |
| `POST /companies` · `PUT /companies/:id` · `DELETE /companies/:id` | Super Admin only. Applies the company rules (code, required fields, TRN format, registration when Active ...). Logo ≤ 300 KB, banner ≤ 1 MB |
| `GET /companies/:id/logo` · `/banner` | The image itself |
| `POST /products/release` | `{ ids, company }` → releases Global Products: a product already in Released Products (same name) is released to the company; otherwise a new Draft is created |
| `GET /released-products?company=AE01` | Products released to a company (number, name, category, status, completeness, price) |
| `GET /released-products/:company/:code` | One product as released to a company: global base details, that company's values, child grids, `_version` |
| `GET /released-products/refs` · `/blank?company=` | Every product's identifiers (duplicate checks, Replaced By) · new-product defaults |
| `POST /released-products` | Create a Draft. The number comes from the Item Category's sequence (FG-000013); Item Category defaults apply |
| `PUT /released-products/:company/:code` | Update. `_version` gives 409 on a conflict; a change reason is required once the product has left Draft; locked fields are refused |
| `POST /released-products/:company/:code/transition` | Workflow: `{ action: submit\|approve\|reject\|block\|unblock\|phaseOut\|obsolete\|archive, reason?, effectiveDate?, replacedById? }`. Submit needs 100 % completeness; the submitter can't approve (Super Admin can); a future date schedules the change |
| `POST /released-products/:company/:code/cancel-schedule` | Cancel a scheduled status change |
| `POST /released-products/:code/release` | `{ company }`: release an existing product to another company; base details are shared, company values start from that company's defaults |
| `DELETE /released-products/:company/:code` | Drafts without stock transactions only; the last release removes the product |
| `PUT` · `GET` · `DELETE /released-products/:code/image` | Product image: body is the JPG/PNG (≤ 5 MB, content checked) |
| `POST /released-products/:code/docs` · `GET` · `DELETE …/docs/:line` | Attachments: body is the file, headers `X-File-Name` and `X-Doc-Type`. Same name again = next version. PDF, image, text, Word, Excel ≤ 10 MB |
| `GET /ai/status` · `POST /ai/ask` | Infinity AI. `{ question, moduleId?, history? }` → `{ text, metrics, bullets, links }` |

Roles: a Super Admin can change everything. An Admin can read everything but gets 403 when changing pages under System administration › Company Structures, Security and Control, System configuration and Tax Setup.

## Infinity AI

`POST /ai/ask` totals the relevant pages (records by status, with money sums), adds any records the question names by number, and sends that to OpenAI with instructions to answer only from those figures. The model returns structured JSON that the AI panel shows as text, figures and links; links to pages that don't exist are dropped. Set `OPENAI_MODEL` to the model you want (default `gpt-4o-mini`). Without `OPENAI_API_KEY` the endpoint returns 503 and the rest of the API works normally. Each person can ask 20 questions a minute.

## Tests

```bash
createdb infinity_test
TEST_DATABASE_URL=postgres://localhost/infinity_test npm test
```

25 tests run the API against a real database (it is wiped first) and a stand-in OpenAI server: sign-in and lockout, roles, validation, numbering, concurrent edits, delete and restore, companies and images, release, preferences, AI and password change.

## Released Products notes

- **Virus scan:** attachments are stored with `scan_status = 'Pending'`. Connect a scanner (for example ClamAV) to set `Clean` or `Infected`; infected files can't be downloaded.
- **Scheduler:** future-dated status changes are applied the next time the product or its list is read on or after the effective date. For a strict cut-over at midnight, call the list endpoint from a scheduled job.
- **Master lists** (brands, vendors, categories, sites, warehouses ...) are seeded from `src/app/core/product-masters.ts` with fixed ids. Maintain them there, or build master-data pages on the `lookup` table.
- **Translations:** Product Name, Long Description and Sales Text are marked translatable in the specification; this build stores one language.

## Security notes

- Passwords are bcrypt hashes; unknown usernames take the same time to reject as wrong passwords.
- Sessions are signed tokens (12 hours, or 30 days with "Keep me signed in"). Changing a password ends earlier sessions. Signing out forgets the token in the browser; to cut off a stolen token sooner, change that user's password or `JWT_SECRET`.
- Every change is checked on the server against the user's role and the page's field rules, whatever the app shows.
- Use HTTPS in production and a strong `JWT_SECRET`, and change both default passwords.
