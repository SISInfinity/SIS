# SIS Infinity

Enterprise resource planning application: an Angular 21 front end (standalone components, signals, zoneless change detection, TypeScript, HTML and CSS, no UI library) and a Node.js API on PostgreSQL in [`server/`](server/README.md), with Infinity AI answered through the OpenAI API.

**Deploying:** see [DEPLOY.md](DEPLOY.md) for Cloudflare Pages (web app), Render (API) and Neon (database).

## Run

The app and the API run separately. Node 20.19+ or 22.12+ and PostgreSQL 14+ are required.

```bash
# 1. API and database (see server/README.md)
cd server && npm install && cp .env.example .env   # set DATABASE_URL, JWT_SECRET, OPENAI_API_KEY
npm run db:setup && npm run dev                    # http://localhost:3000/api

# 2. App, in another terminal from the project root
npm install
npm start          # http://localhost:4200, forwards /api to the API
npm run build      # production build in dist/infinity/browser, calls /api on its own host
```

Sign in as **admin / admin123** or **superadmin / Super@123** and change both passwords.

**Demo mode** runs the app with no server: data is generated in the browser and resets on reload. Use `npm run start:demo` or `npm run build:demo`. The shareable preview is a demo build.

Where the app finds the API is set in `src/environments/environment.ts` (`apiUrl`, default `/api`). To serve everything from one host, set `STATIC_DIR=../dist/infinity/browser` in the API's `.env`.

## Architecture

The application is metadata-driven. One registry describes every module, entity, column, workspace KPI and work list; four page templates render all 20 modules.

```
src/app/
  core/
    models.ts               Domain types: ModuleDef, PageDef, ColumnDef, WorkspaceDef, KpiDef
    registry.ts             The 20 modules, their entities, columns, workspaces and status tones
    pools.ts                Sample-data vocabularies (all fictitious)
    data.service.ts         Data layer: async reads with latency, CRUD, aggregates, global record search
    insights.service.ts     Infinity AI: answers computed from live records, each linked to the rows behind it
    ui-state.service.ts     Theme, pane and overlay state; persisted preferences
    session.service.ts      Signed-in user; personal lists are stored under the user id
    company.service.ts      Company details (addresses, contacts, tax, registrations, bank, trade)
    workbench.service.ts    Favorites, recent destinations, selected workspaces (per user)
    nav-index.ts            Destination index used by the search and command palette
    breadcrumb.service.ts   Pages publish their trail; the command bar displays it
    storage.ts              Guarded localStorage access (works when storage is unavailable)
  shell/
    command-bar             Brand, location trail (breadcrumb), one Search-or-command control, AI, notifications, theme, account
    module-explorer         Left navigation: the 20 modules (Home is reached from the logo or the trail); a module opens its menu in a flyout to the right,
                            where each menu (Transactions, Masters, Inquiries, Setup) expands its pages underneath;
                            one icon expands or collapses all menus; each page has a favorite star
    workbench               Right pane: Favorites (top 5), Selected workspaces (top 5), Recent
    command-palette         Ctrl/Cmd+K or /: search pages and records and run commands in one place
    ai-panel                Infinity AI assistant
    toasts
  shared/
    data-grid               Sort, filter, status segments, column chooser and resize, selection, totals, CSV export, keyboard
    charts                  Trend chart with crosshair tooltip, bar list, sparkline (hand-built SVG)
    kpi-tile, page-header, status-pill, icon (custom line icon set)
  pages/
    home                    Insights, cross-module KPIs, cash flow chart, work queue, module tiles
    workspace               Per-module workspace: KPIs, trend, status mix, action list, page links
    list-page               Entity list for any module page
    record-page             Record form with collapsible sections, validation, Ctrl+S
    company/                Company (legal entity): list-and-details page with an action bar, read and edit
                            modes (F2 to edit, Ctrl+S to save), sections that summarise themselves when
                            collapsed, and editable address and contact tables
src/styles/                 tokens.css (light/dark), base, shell, components, pages
```

### Sign-in and roles

Every page needs a signed-in user; anyone else is sent to `#/login` and returned to the page they asked for after signing in.

| Username | Password | Role | Can do |
|---|---|---|---|
| `admin` | `admin123` | Administrator | Everything except major changes. System-wide settings are view only. |
| `superadmin` | `Super@123` | Super Administrator | Everything, including major changes. |

Major changes are pages under these System administration menus: **Company Structures**, **Security and Control**, **System configuration** and **Tax Setup** (`SUPER_ADMIN_MENUS` in `core/permissions.service.ts`). For an Administrator those pages show a "View only" note, a lock in the menu, and no New, Edit, Save or Delete actions.

- Five wrong passwords lock sign-in for 30 seconds.
- "Keep me signed in on this device" keeps the session after the browser closes; otherwise it ends with the tab.
- Favorites, recent pages and selected workspaces are kept per user.

> **Security:** with the API, sign-in, lockout and roles are enforced on the server (bcrypt passwords, signed session tokens, role checks on every change); the browser's hiding of buttons is only a convenience. In demo mode sign-in runs in the browser and is not a security boundary. Change both default passwords before going live.

### Routes

| Route | Page |
|---|---|
| `#/login` | Sign in |
| `#/` | Home |
| `#/m/:module` | Module workspace (Accounts payable has none and opens Vendor invoices) |
| `#/m/product-management/released-products` | Released Products list (click a product to open it) |
| `#/m/product-management/released-products/:company-:code` | One released product |
| `#/m/:module/:page` | Entity list, optional `?status=` pre-filter |
| `#/m/:module/:page/:record` | Record form (`new` creates) |

### Connection to the API

`core/api.service.ts` sends requests with the signed-in user's token; a 401 returns the user to sign-in. With `apiUrl` set:

- `DataService` loads, saves, deletes and restores records through the API and caches each page, so dashboards, related grids and search read the cache and refresh when it fills.
- `AuthService` signs in through `/auth/login`; `CompanyService` reads and saves companies (with logo and banner) through `/companies`; `WorkbenchService` saves favorites, recent pages and workspaces to `/me/preferences`, so they follow the user to other devices.
- Infinity AI asks `/ai/ask`. In demo mode it answers from in-browser data instead.
- Server validation messages appear on the matching fields, and a save that clashes with someone else's offers Reload.

The sample data, page definitions, company rules and Super Admin rule live in plain TypeScript files under `src/app/core` that both the app and the API import.

### Adding an entity

Add a `PageDef` to the module in `registry.ts`. Navigation, search, the command palette, grids and forms pick it up automatically.

### Advanced grid and related grids

Pages with `advancedGrid: true` (Global Products, Matrix Products, Released Products) use the advanced grid:

- **Column header menu** (click a header): sort, filter, group by the column, move it left or right, or hide it. Columns with few distinct values filter by ticking values (with counts); text, number and date columns filter by a condition (contains, is exactly, begins with, greater than, between, after, and so on).
- **Filter chips** above the grid show every active filter and grouping; remove one or clear all.
- **Quick filter** can search all columns or one chosen column.
- **Grid options:** show totals (record count and sums), freeze the first column, group by a column (collapsible groups with counts and subtotals), reset the layout.
- Drag a column header onto another to move it. Column order, widths, hidden columns, grouping, totals and freezing are saved per grid and per browser.

A page can list `related` grids for its record page: rows from another page whose `key` equals this record's `match` field. A product record shows **Released to companies**, **Category assignments**, **Bills of materials** and **Operations**; a released product shows the last three. Each is a compact advanced grid, and double-clicking or opening a row goes to that record.

### Action pane and record header

A page can declare `actionPane` (tabs of grouped commands) and `headerFields` (fields summarised at the top of the record). Global Products uses both:

- **Main commands** stay visible at the start of the pane: New, Edit and Delete on the list; Save, New, Delete and Close on the record. Commands that change data are hidden from view-only users.
- **Tabs** (Product, Product master, Engineer, Options) open a ribbon of grouped commands. Click the open tab to fold the ribbon away; the choice is remembered on the device. "Find a command" searches every tab.
- A command either opens a related page (`go: 'bom-mapping'`) or runs a command (`run: 'release'`). Built-in commands are handled by the list and record pages; page-specific ones live in `core/page-actions.ts`.
- **Release products** adds the selected products (or the open product) to Released Products for AE01 as Draft, skipping ones already released there.
- The **record header** shows Product number, name, type, subtype, category and status, and updates as you edit.

### Module menus

By default a module's menus are Transactions, Masters, Inquiries and Setup. A module can define its own menus and their order with `menus`, and each page names its menu in `group`. System administration uses this:

| Menu | Pages |
|---|---|
| Company Structures | Company, Company hierarchies, Departments |
| Data management | Data entities, Data templates, Migration history |
| Device setup | Device list, Device logs, Devices configuration |
| Email setup | Email templates, Email history, Email configuration |
| Integration | Integrations, Endpoints, Integration logs |
| Report setup | Report designer, Report mapping, Report configuration |
| Security and Control | Users, Role assign, Segregation of duties, License configuration (user licences), Security configuration |
| System configuration | License configuration (subscriptions), Feature management, Batch jobs, System configuration |
| Tax Setup | Tax codes, Tax groups, Tax Assign |

Product management (a page can also name a sub-menu in `subgroup`, shown as a third level under its menu):

| Menu | Pages |
|---|---|
| Products | Global Products, Released Products, Products by category |
| Manufacturing | BOM mapping, Finish Goods, Raw materials, Operations, Product vs Operations |
| Reports | Products report |
| Categories | Category, Category hierarchies |
| Setup | Product management configuration, Authorization process, Product relationship types, Product lifecycle state |
| Setup > Dimension | Product dimension, Storage dimension, Tracking dimension |
| Setup > Matrix type | Colors, Sizes, Type |
| Setup > Unit of measurement | Unit, Unit Mapping |

Matrix Products is not in the menu (`inMenu: false`); it opens from a product's action pane under Variants > Matrix products, and from search.

### Procurement menus

Procurement has nine menus, each with its pages and sub-menus (defined in `core/registry.ts`, `PROC_ENTRIES`):

- **Purchase orders**: Purchase orders, My Purchase order, Draft / InReview / Approved / Confirm / Cancelled / GRN purchase orders; *Follow-up* (Backorder purchase lines details, Open purchase order lines); *Planned purchase orders* (Planned purchase orders, Planned purchase orders overdue); *Receiving products* (Product receipt, Product receipts not invoiced, Products received from consignment inventory).
- **Purchase requisitions**: Purchase requisitions, My Purchase requisitions; *Follow-up* (assigned to me, details); *Purchase requisition processing* (Consolidation, Release, Auto Release).
- **Quotations**: Quotations, Open Quotations; *Follow-up* (Sent, follow-up, journals, Reminder, Summary).
- **Suppliers**: Global / Released / Inactive Supplier; *Supplier/item relations* (Approved Supplier vs item, vs Category); *Supplier Portal* (Supplier Onboarding, Supplier Portal requests).
- **Purchase agreements**: Purchase agreements, Purchase agreement fulfillment.
- **Consignment**: Consignment orders, Inventory ownership change.
- **Inquiries and reports**: GRN Register, Transaction Receiving Register, Global Transaction Receiving Register, and the sub-menus Order posting, Transaction reports, Supplier reports, Procurement category reports, Status, Supplier statistics, Quotations statistics, Purchase requisition statistics and Supply risk assessment.
- **Tasks**: Finalize purchase orders, Create direct delivery, Create rush orders.
- **Configuration**: Procurement configuration, Procurement Authorization process, and code lists under Suppliers, Supplier collaboration, Policies, Prices and discounts, Catalogs, Charges, Distribution, Savings report form setup, Quotations and Purchase orders.

**Filtered views.** Pages such as *Draft purchase orders*, *GRN purchase orders*, *My Purchase order*, *Purchase requisitions assigned to me*, *Open Quotations*, *Inactive Supplier*, *Backorder purchase lines details* and *Product receipts not invoiced* are views (`PageDef.view`): they show another page's records filtered by status and/or by the signed-in user ("My ..." pages match the buyer, requester or approver), and open, save and delete those records on the source page, so a draft confirmed from *Draft purchase orders* leaves that list. The SQL view for each (`db/views.sql`) selects from the source page with the same status filter. Purchase order statuses: Draft, In review, Approved, Confirmed, Partially received, Received, Invoiced, Cancelled.

### Released Products

`#/m/product-management/released-products` opens the product list for the company shown in the header: number, name, category, type, primary category, brand, base UoM, barcode, sales price, primary vendor, stocked, lifecycle status and completeness (purchase price, released-to companies and last change are in the column chooser), with search, status filters, sorting and CSV export. Click a product to open it (`/AE01-FG-000012`); **All products** goes back, the arrows step through the list, and the *Released to* company chips switch to another company's values for the same product. The details form has ten sections: General, Classification, Units & Physical, Variants, Inventory, Procurement, Sales, Manufacturing, Costing & Planning, and Lifecycle & Workflow.

The summary card shows the product's key values next to its name: base unit, sales price, purchase price, average cost, primary vendor, lead time, default warehouse, safety stock and owning company. Each section's field groups flow down balanced columns (as many as the width allows), so short groups don't leave empty space; on narrow screens everything stacks into one column.

**Page layout (every master and transaction page):** each list and record page follows the Released Products layout. The command bar (action pane) comes first, with no title row above it; it is 4px (about 1 mm) under the header with 8px (about 2 mm) at the left and right, and 4px between panels. Pages without their own pane get a standard one (`core/default-pane.ts`): a tab for the page's record (New, Edit/Save, Delete, Export), one tab per menu of the module linking its other pages, and Options (Refresh, Add to favorites, Copy link, Print). Lists open a record on a single click. Record pages start with a summary card (icon, number, name, status and key values) and place small sections side by side so there are no empty strips. The Company page keeps its list and details, with the company's name and status in its toolbar.

**Visual style: glassmorphism (`styles/glass.css`).** Top bar, sidebar, workbench, cards, panels, menus and dialogs are frosted glass over a soft ambient background, each with a faint inner light line on the top edge. Cards and panels have 16px corners; inputs and buttons 10px. Data tables sit on a more opaque glass layer so figures stay crisp. Browsers without backdrop blur, or with reduced transparency turned on, get solid surfaces.

**Header user and company:** the top bar shows a user icon with the current company code (for example `AE01`). Click it for the account menu, which lists every company; picking one switches the working company (remembered per user) and the Released Products list follows it.

**Multi-select on the Released Products list.** Each row has a checkbox on the left (the header box selects every product on the page; Space ticks the current row). Clicking the checkbox column selects without opening; clicking anywhere else on the row opens the product. With rows ticked, the command bar offers **Open** (exactly one row) and **Delete drafts** (deletes the ticked drafts that have no stock transactions and names any it keeps). Switching company clears the selection.

**Released Products list fits the window.** The product table fills the page down to the bottom (8px gap) at any window size; the records scroll inside it while the filter bar, column titles and pager stay visible. Closing the options under the tabs gives the table more rows.

**Frozen header (every master and transaction page).** The command bar and tabs always stay on top while you scroll; there is no Pin menu. Lists keep the filter bar and column titles in view (the table scrolls inside the window); a record's summary card scrolls with the page.

**Expand all / Collapse all** is a single icon button (no text) at the left of the tab row on every record page, before the first tab.

Every tab's options open at the same height and spacing: icons on one line, labels always get two lines (longer labels are clipped), and a tab with nothing available shows a short note instead of an empty strip.

**Options under the tabs (sub pane).** Right after the tabs on every page, two icon buttons control the options under the tabs: the arrow opens or closes them, and the pin keeps them open while you scroll (unpinned, they hide once you scroll and the tabs stay; the arrow brings them back). On Released Products the pin is also under *Options > Pin options* and is remembered per user, separately for the list and a product; elsewhere it is remembered on this device.

**Released Products: frozen tabs, pinnable options.** On Released Products (list and product) the command bar with the tabs **Product, Purchase, Sell, Inventory, Manufacturing, Plan, General, Setup, Options** is always frozen at the top. The options under the open tab (the ribbon, e.g. Edit, Release to company, General, Classification … under *Product*) are pinned or unpinned with the pin next to the tabs (also *Options > Pin options*). Pinned (default), they stay open while you scroll; unpinned, they hide once you scroll down (the tabs stay) and come back near the top. Clicking a tab while they are hidden shows them until you scroll again. List and product keep separate settings, remembered per user.

The page header is an action pane with nine tabs: **Product, Purchase, Sell, Inventory, Manufacturing, Plan, General, Setup, Options**. Each tab groups the commands for that area: jumps to its section of the form (Procurement settings, Approved vendors, Inventory settings …), links to the related lists (purchase orders, on-hand, movements, bills of materials, production orders, quality orders …), the lifecycle steps that apply right now (General > Lifecycle), the product setup pages (Setup), and page options (refresh, pin options, copy link, print). Links marked for the product open the list already filtered by the product's name (`?q=`), or by its primary vendor for purchase orders, agreements and vendor invoices. New, Edit, Save/Discard and the next workflow step stay on the left of the pane.

- **One specification drives everything.** `core/product-data.ts` lists every field with its section, data level, database column, type and length, control, default and rule. The page, the API and the database read it, and a test checks every column exists.
- **Global and company.** The product's base details (identification, description, classification, units and dimensions, variants, shelf life, sales text, engineering revision, lifecycle) are global: one value shared by every company. Price, tax, stock, sales, purchasing, planning, production and costing belong to each company the product is released to. Choose the company at the top; fieldsets with company values carry that company's badge (for example **AE01**).
- **Rules** (`core/product-rules.ts`, shared with the API): fields show, hide and become mandatory as the specification says (Service hides Variants, Inventory and Manufacturing; not stocked, purchasable or sellable hides those fields; catch weight, hazardous, batch tracked, Make, Rule-based, Min-Max and so on). Also checked: GS1 check digits and unique GTINs, unique manufacturer part numbers, leaf-only categories, template attributes, UoM classes and conversions for every unit used, gross ≥ net, min ≤ max, the primary vendor on the Approved Vendor List, overlapping vendor validity, FEFO needs shelf life, the location in the default warehouse, approved BOMs for Make, no LIFO, and a company status no less restrictive than the global status. A duplicate name or an expiring certificate gives a warning.
- **Locks.** Product number, base UoM, batch and serial tracking and valuation lock after the first stock transaction; Category once numbered; Variant Enabled while the product has variants; standard cost and revision once released; Allow Negative Stock is Super Admin only.
- **Completeness and workflow.** Completeness is the share of mandatory fields filled. A Draft can be saved incomplete; Submit needs 100 %. Draft → In Review → Active (version + 1), then Blocked, Phase-Out, Obsolete, Archived. The submitter can't approve their own product (a Super Admin can). Changes after Draft need a reason. A future effective date schedules the change.
- **Numbers** come from the Category's sequence (RM-, SFG-, FG-, TRD-, CONS-, SPR-, PKG-, SRV-, KIT-).
- **Variants:** tick Variant Enabled, allow dimension values and generate variants; numbers like FG-000012-L-YEL are immutable, names follow the naming rule, the price adjustment is per company.
- **Files:** product image (JPG/PNG ≤ 5 MB) and versioned attachments (drag and drop). They upload when you save.
- **Release to company** shares the base details with another company; its price, tax, stock, purchasing, planning and costing start from that company's defaults (warehouse, prices and the vendor list are set there). Release on Global Products uses the same logic.

Sample data: the 18 Global Products plus a service, a kit, a hazardous aerosol and a vest with size and colour variants, released to AE01, with some also in AE02 and SA01, in Draft, In Review, Active, Phase-Out and Blocked.

## Keyboard

| Keys | Action |
|---|---|
| Ctrl/Cmd + K or / | Search or run a command |
| Ctrl/Cmd + J | Infinity AI |
| Ctrl/Cmd + B | Collapse or expand navigation |
| Ctrl/Cmd + . | Show or hide the workbench |
| Alt + O | Open Purchase orders |
| Alt + S | Open Sales orders |
| Alt + P | Open Released Products |
| Alt + N | New record on the current list |
| ↑ ↓ Home End PgUp PgDn | Move through grid rows |
| Space / Enter | Select / open a row |
| Ctrl/Cmd + S, Esc | Save / close a record |
| → / ← / Esc in Module Explorer | Open a module's menu / close a menu or the flyout |

### Company creation rules

| Item | Rule |
|---|---|
| Company code | Required, up to 5 capital letters or digits, can't change after creation |
| Name, Company type, Country | Required |
| Parent company | Optional |
| Legal address, Contact details, Bank accounts, Number sequences | Optional at creation |
| Company registration numbers | Required before the company can be set to Active (trade license number and a valid expiry date) |
| Tax registration number | Required when the VAT registration type is not "Not registered"; 15 digits (UAE, Saudi Arabia, Bahrain) or OM plus 10 digits (Oman) |
| Foreign trade and logistics, Branding | Optional |

New companies start Inactive, so they can be created with only the required fields. Optional table rows (addresses, contacts, bank accounts, sequences) are validated only when present. Choosing a country on a new company fills in currency, time zone, language and tax authority. The setup checklist at the top of the record shows which sections are complete.

**Branding (per company):** each company has its own logo (PNG, JPG, SVG or WebP, up to 300 KB) and banner (about 1600 × 400 px, up to 1 MB). Upload with the button or drag a file onto the box while editing; a document header preview shows how they combine with the brand color, name and footer. The logo also appears in the company list. Images are kept as data URLs in `CompanyBranding`; with a backend, upload the files to storage and save their URLs instead.

### Per-user favorites

Favorites, recent destinations and selected workspaces belong to the signed-in user (`SessionService.user`) and are stored under `infinity.user.<id>.*`. A page starred in the module menu, on the page header or from the command palette is the same favorite everywhere for that user. In this build they persist in the browser; to share them across devices, load and save these three lists through your user-preferences API in `WorkbenchService.load()` and its save effects.
