import { ColumnDef, ModuleDef, PageDef, PaneTab, Row } from './models';
import { POOLS } from './pools';

/* ------------------------------------------------------------------ */
/* Column builders — keep entity definitions compact and consistent.   */
/* ------------------------------------------------------------------ */
type X = Partial<ColumnDef>;
const id = (prefix: string, label: string, x: X = {}): ColumnDef =>
  ({ key: 'id', label, type: 'id', gen: { k: 'seq', prefix }, width: 132, readonly: true, ...x });
const txt = (key: string, label: string, pool: string, x: X = {}): ColumnDef =>
  ({ key, label, type: 'text', gen: { k: 'pool', pool }, width: 190, ...x });
const cyc = (key: string, label: string, pool: readonly string[], x: X = {}): ColumnDef =>
  ({ key, label, type: 'text', gen: { k: 'cycle', pool }, width: 200, ...x });
const list = (key: string, label: string, pool: readonly string[], x: X = {}): ColumnDef =>
  ({ key, label, type: 'text', gen: { k: 'pool', pool }, width: 150, options: pool, ...x });
const pat = (key: string, label: string, fmt: string, x: X = {}): ColumnDef =>
  ({ key, label, type: 'text', gen: { k: 'pattern', fmt }, width: 140, ...x });
const dt = (key: string, label: string, from: number, to: number, x: X = {}): ColumnDef =>
  ({ key, label, type: 'date', gen: { k: 'date', from, to }, width: 118, ...x });
const money = (key: string, label: string, min: number, max: number, x: X = {}): ColumnDef =>
  ({ key, label, type: 'money', gen: { k: 'range', min, max, dp: 2 }, width: 140, section: 'Financials', ...x });
const num = (key: string, label: string, min: number, max: number, x: X = {}): ColumnDef =>
  ({ key, label, type: 'number', gen: { k: 'range', min, max, dp: 0 }, width: 104, ...x });
const pct = (key: string, label: string, min: number, max: number, x: X = {}): ColumnDef =>
  ({ key, label, type: 'percent', gen: { k: 'range', min, max, dp: 1 }, width: 104, ...x });
const st = (key: string, label: string, options: readonly string[], weights?: readonly number[], x: X = {}): ColumnDef =>
  ({ key, label, type: 'status', gen: { k: 'status', options, weights }, width: 150, options, ...x });
const status = (options: readonly string[], weights?: readonly number[]) => st('status', 'Status', options, weights);
const derived = (c: ColumnDef): ColumnDef => ({ ...c, gen: { k: 'derived' }, readonly: true });

/* ------------------------------------------------------------------ */
/* Derivation helpers — keep related generated values coherent.        */
/* ------------------------------------------------------------------ */
export const TODAY = new Date(2026, 9, 11);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a: string, b: Date) => Math.round((b.getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000);
const termDays = (t: unknown) => ({ 'Net 15': 15, 'Net 30': 30, 'Net 45': 45, 'Net 60': 60 } as Record<string, number>)[String(t)] ?? 30;
const r2 = (n: number) => Math.round(n * 100) / 100;

function due(dateKey: string, dueKey: string, days: number | ((r: Row) => number)) {
  return (r: Row) => { r[dueKey] = addDays(String(r[dateKey]), typeof days === 'function' ? days(r) : days); };
}

/* ------------------------------------------------------------------ */
/* Chart of accounts — used by General Ledger pages.                   */
/* ------------------------------------------------------------------ */
const COA: [string, string, string][] = [
  ['110100', 'Cash on hand', 'Asset'], ['110200', 'Bank – operating', 'Asset'], ['120100', 'Accounts receivable', 'Asset'],
  ['130100', 'Inventory – raw materials', 'Asset'], ['130200', 'Inventory – finished goods', 'Asset'], ['140100', 'Prepaid expenses', 'Asset'],
  ['150100', 'Plant and machinery', 'Asset'], ['150900', 'Accumulated depreciation', 'Asset'], ['210100', 'Accounts payable', 'Liability'],
  ['210300', 'Accrued liabilities', 'Liability'], ['220100', 'VAT payable', 'Liability'], ['230100', 'Employee end-of-service', 'Liability'],
  ['310100', 'Share capital', 'Equity'], ['320100', 'Retained earnings', 'Equity'], ['410100', 'Revenue – products', 'Revenue'],
  ['410200', 'Revenue – services', 'Revenue'], ['420100', 'Other income', 'Revenue'], ['510100', 'Cost of goods sold', 'Expense'],
  ['610100', 'Salaries and wages', 'Expense'], ['610300', 'Rent', 'Expense'], ['610400', 'Utilities', 'Expense'],
  ['620100', 'Depreciation expense', 'Expense'], ['630100', 'Freight and logistics', 'Expense'], ['640100', 'Bank charges', 'Expense'],
];
/* Lists used directly in column definitions (must exist before MODULES is built). */
const REPORT_DESIGNS = ['Sales invoice A4', 'Sales invoice bilingual', 'Purchase order', 'Delivery note', 'Packing slip', 'Payment voucher', 'Customer statement', 'Quotation', 'Credit note', 'Goods received note', 'Pick list', 'Payslip', 'Cheque layout', 'Tax invoice (VAT)'];
const TAX_GROUPS = ['Domestic customers', 'GCC customers', 'Export customers', 'Domestic vendors', 'Import vendors', 'Exempt entities'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ------------------------------------------------------------------ */
/* The 20 modules.                                                     */
/* ------------------------------------------------------------------ */
/**
 * Action pane for products: tabs of grouped commands above the product list and form.
 * `go` opens a related page; `run` is handled by the page (see core/page-actions.ts).
 */
const PRODUCT_PANE: readonly PaneTab[] = [
  {
    name: 'Product',
    groups: [
      { name: 'Maintain', actions: [
        { label: 'Release products', icon: 'send', run: 'release', needsRecord: true, changes: true },
        { label: 'Categories', icon: 'tag', go: 'products-by-category' },
        { label: 'Unit conversions', icon: 'mapping', go: 'unit-mapping' },
      ] },
      { name: 'View', actions: [
        { label: 'Released products', icon: 'check', go: 'released-products' },
        { label: 'Lifecycle states', icon: 'refresh', go: 'lifecycle-states' },
        { label: 'Relationship types', icon: 'endpoint', go: 'relationship-types' },
      ] },
    ],
  },
  {
    name: 'Product master',
    groups: [
      { name: 'Variants', actions: [{ label: 'Matrix products', icon: 'grid', go: 'matrix-products' }] },
      { name: 'Matrix type', actions: [
        { label: 'Colors', icon: 'palette', go: 'colors' },
        { label: 'Sizes', icon: 'ruler', go: 'sizes' },
        { label: 'Types', icon: 'designer', go: 'matrix-types' },
      ] },
      { name: 'Dimension groups', actions: [
        { label: 'Product', icon: 'grid', go: 'product-dimensions' },
        { label: 'Storage', icon: 'warehouse', go: 'storage-dimensions' },
        { label: 'Tracking', icon: 'badge', go: 'tracking-dimensions' },
      ] },
    ],
  },
  {
    name: 'Engineer',
    groups: [
      { name: 'Structure', actions: [
        { label: 'Bills of materials', icon: 'layers', go: 'bom-mapping' },
        { label: 'Operations', icon: 'settings', go: 'product-operations' },
      ] },
      { name: 'Materials', actions: [
        { label: 'Finish goods', icon: 'boxes', go: 'finished-goods' },
        { label: 'Raw materials', icon: 'database', go: 'raw-materials' },
      ] },
    ],
  },
  {
    name: 'Options',
    groups: [
      { name: 'Page options', actions: [
        { label: 'Refresh', icon: 'refresh', run: 'refresh' },
        { label: 'Export to CSV', icon: 'download', run: 'export', on: 'list' },
      ] },
      { name: 'Reports', actions: [{ label: 'Products report', icon: 'inquiry', go: 'products-report' }] },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Procurement — menus, sub-menus and pages.                           */
/* ------------------------------------------------------------------ */
const PROC_MENUS = ['Purchase orders', 'Purchase requisitions', 'Quotations', 'Suppliers', 'Purchase agreements', 'Consignment', 'Inquiries and reports', 'Tasks', 'Configuration'];
const PO_STATUSES = ['Draft', 'In review', 'Approved', 'Confirmed', 'Partially received', 'Received', 'Invoiced', 'Cancelled'];
const PR_STATUSES = ['Draft', 'In review', 'Approved', 'Rejected', 'Ordered'];
const RFQ_STATUSES = ['Draft', 'Sent', 'Bids received', 'Awarded', 'Closed'];
const SUPPLIER_STATUSES = ['Active', 'On hold', 'Inactive'];
const SUPPLIER_GROUPS = ['Local suppliers', 'GCC suppliers', 'International', 'Service providers', 'Intercompany', 'One-time suppliers'];
const CATEGORY_NAMES = ['Raw materials', 'Electrical', 'Packaging', 'Safety and PPE', 'IT hardware', 'Facility services', 'Logistics services', 'Lubricants', 'Spare parts', 'Office supplies'];
const COUNTRIES = ['AE · United Arab Emirates', 'SA · Saudi Arabia', 'OM · Oman', 'IN · India', 'CN · China', 'DE · Germany', 'TR · Turkey', 'IT · Italy'];
/** Signed-in users show up as buyers, requesters and approvers on some rows, so "My ..." pages have records. */
const ME = (i: number) => (i % 6 === 0 ? 'Admin' : i % 9 === 0 ? 'Super Admin' : '');

/** Column sets for the procurement pages, by kind. */
const PROC_KINDS: Record<string, () => { cols: ColumnDef[]; title: string; noun: string; count: number; derive?: PageDef['derive'] }> = {
  poLines: () => ({ noun: 'order line', title: 'item', count: 60, cols: [
    pat('id', 'Purchase order', 'PO-######', { type: 'id', width: 132, readonly: true }), num('line', 'Line', 1, 12), txt('item', 'Item', 'items', { width: 200 }),
    txt('supplier', 'Supplier', 'vendors', { width: 210 }), num('ordered', 'Ordered qty', 10, 900), num('received', 'Received qty', 0, 600),
    derived(num('remaining', 'Remaining qty', 0, 0)), dt('delivery', 'Delivery date', -40, 60), money('amount', 'Line amount', 200, 90000),
    status(['Open', 'Backordered', 'Partially received'], [3, 2, 2])],
    derive: (r) => { r['received'] = Math.min(Number(r['received']), Number(r['ordered'])); r['remaining'] = Number(r['ordered']) - Number(r['received']); } }),
  planned: () => ({ noun: 'planned order', title: 'item', count: 40, cols: [
    id('PLO-', 'Planned order'), txt('item', 'Item', 'items', { width: 200 }), txt('supplier', 'Supplier', 'vendors', { width: 210 }), num('qty', 'Quantity', 10, 800),
    dt('requirement', 'Requirement date', -20, 60), dt('orderDate', 'Order date', -30, 40), txt('warehouse', 'Warehouse', 'warehouses', { width: 170 }),
    status(['Planned', 'Approved', 'Firmed', 'Overdue'], [4, 2, 1, 0])],
    derive: (r) => { if (r['status'] !== 'Firmed' && daysBetween(String(r['orderDate']), TODAY) > 0) r['status'] = 'Overdue'; } }),
  receipt: () => ({ noun: 'product receipt', title: 'supplier', count: 70, cols: [
    id('GRN-', 'Product receipt'), pat('po', 'Purchase order', 'PO-######'), txt('supplier', 'Supplier', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }),
    num('qty', 'Received qty', 5, 600), dt('date', 'Receipt date', -60, 0), txt('warehouse', 'Warehouse', 'warehouses', { width: 170 }), money('amount', 'Amount', 300, 85000),
    status(['Posted', 'Invoiced', 'Not invoiced'], [2, 4, 2])] }),
  consignRecv: () => ({ noun: 'consignment receipt', title: 'supplier', count: 30, cols: [
    id('CRC-', 'Receipt'), txt('supplier', 'Owner (supplier)', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }), num('qty', 'Quantity', 5, 400),
    dt('date', 'Received', -60, 0), txt('warehouse', 'Warehouse', 'warehouses', { width: 170 }), status(['Received', 'Ownership changed', 'Returned'], [4, 2, 1])] }),
  prLines: () => ({ noun: 'requisition line', title: 'item', count: 70, cols: [
    pat('id', 'Requisition', 'PRQ-######', { type: 'id', width: 132, readonly: true }), num('line', 'Line', 1, 8), txt('item', 'Item', 'items', { width: 200 }),
    list('category', 'Procurement category', CATEGORY_NAMES, { width: 170 }), num('qty', 'Quantity', 1, 300), money('amount', 'Estimated amount', 100, 40000),
    txt('requester', 'Requester', 'people', { width: 160 }), list('supplier', 'Suggested supplier', POOLS['vendors'], { width: 210 }), status(PR_STATUSES, [1, 3, 2, 0.5, 4])] }),
  prProcess: () => ({ noun: 'processing run', title: 'category', count: 18, cols: [
    id('PRP-', 'Run'), list('category', 'Procurement category', CATEGORY_NAMES, { width: 170 }), num('requisitions', 'Requisitions', 1, 25), num('lines', 'Lines', 2, 80),
    txt('buyer', 'Buyer', 'people', { width: 160 }), dt('date', 'Run date', -30, 0), money('amount', 'Amount', 1000, 250000), status(['Pending', 'Processed', 'Failed'], [2, 5, 0.5])] }),
  rfqFollow: () => ({ noun: 'quotation reply', title: 'supplier', count: 45, cols: [
    pat('id', 'Quotation', 'RFQ-######', { type: 'id', width: 132, readonly: true }), txt('supplier', 'Supplier', 'vendors', { width: 210 }), dt('sent', 'Sent', -40, 0),
    dt('reply', 'Reply due', -5, 25), money('amount', 'Quoted amount', 500, 180000), num('reminders', 'Reminders', 0, 3), status(['Sent', 'Replied', 'Declined', 'No reply'], [3, 4, 1, 1])] }),
  supplier: () => ({ noun: 'supplier', title: 'name', count: 18, cols: [
    id('SUP-', 'Supplier'), cyc('name', 'Supplier name', POOLS['vendors'], { width: 220, required: true }), list('group', 'Supplier group', SUPPLIER_GROUPS, { width: 170 }),
    list('country', 'Country', COUNTRIES, { width: 180 }), list('category', 'Main category', CATEGORY_NAMES, { width: 170 }), txt('currency', 'Currency', 'currencies', { width: 100 }),
    txt('terms', 'Payment terms', 'terms', { width: 130 }), status(SUPPLIER_STATUSES, [7, 1, 1.5])] }),
  releasedSupplier: () => ({ noun: 'released supplier', title: 'supplier', count: 30, cols: [
    pat('id', 'Supplier account', 'AE01-SUP-####', { type: 'id', width: 150, readonly: true }), txt('supplier', 'Supplier', 'vendors', { width: 220 }),
    list('company', 'Company', ['AE01', 'AE02', 'OM01', 'SA01'], { width: 100 }), list('group', 'Supplier group', SUPPLIER_GROUPS, { width: 170 }),
    txt('currency', 'Currency', 'currencies', { width: 100 }), txt('terms', 'Payment terms', 'terms', { width: 130 }), money('balance', 'Open balance', 0, 240000),
    status(['Active', 'On hold', 'Blocked'], [7, 1, 0.5])],
    derive: (r) => { r['id'] = `${r['company']}-${String(r['id']).slice(-8)}`; } }),
  relation: () => ({ noun: 'approved supplier', title: 'supplier', count: 40, cols: [
    id('ASL-', 'Approval'), txt('supplier', 'Supplier', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }), dt('from', 'Approved from', -500, -10),
    dt('to', 'Approved to', 30, 700), list('level', 'Approval', ['Approved', 'Preferred', 'Single source'], { width: 140 }), status(['Active', 'Expired', 'Suspended'], [6, 1, 0.5])] }),
  relationCat: () => ({ noun: 'approved supplier', title: 'supplier', count: 30, cols: [
    id('ASC-', 'Approval'), txt('supplier', 'Supplier', 'vendors', { width: 210 }), list('category', 'Procurement category', CATEGORY_NAMES, { width: 180 }),
    dt('from', 'Approved from', -500, -10), dt('to', 'Approved to', 30, 700), list('level', 'Approval', ['Approved', 'Preferred', 'Single source'], { width: 140 }),
    status(['Active', 'Expired', 'Suspended'], [6, 1, 0.5])] }),
  portal: () => ({ noun: 'request', title: 'supplier', count: 28, cols: [
    id('SPR-', 'Request'), list('supplier', 'Supplier', POOLS['vendors'], { width: 210 }), list('type', 'Request type', ['New supplier', 'Bank account change', 'Address change', 'Add contact', 'Certificate upload', 'Category change'], { width: 180 }),
    txt('contact', 'Contact', 'people', { width: 160 }), dt('submitted', 'Submitted', -45, 0), status(['Submitted', 'In review', 'Approved', 'Rejected'], [2, 2, 4, 1])] }),
  onboarding: () => ({ noun: 'onboarding request', title: 'supplier', count: 16, cols: [
    id('ONB-', 'Onboarding'), list('supplier', 'Prospective supplier', ['Sahara Valves', 'Peninsula Cables', 'Blue Lagoon Chemicals', 'Kestrel Automation', 'Al Waha Pallets', 'Orion Safety Gear', 'Saffron Print House', 'Tidewater Pumps'], { width: 210 }),
    list('country', 'Country', COUNTRIES, { width: 180 }), list('category', 'Category', CATEGORY_NAMES, { width: 170 }), txt('owner', 'Procurement owner', 'people', { width: 160 }),
    dt('submitted', 'Submitted', -60, 0), pct('progress', 'Checklist done', 10, 100), status(['Invited', 'Questionnaire', 'Due diligence', 'Approved', 'Rejected'], [1, 2, 2, 3, 0.5])] }),
  fulfillment: () => ({ noun: 'agreement fulfillment', title: 'supplier', count: 26, cols: [
    pat('id', 'Agreement', 'AGR-######', { type: 'id', width: 132, readonly: true }), txt('supplier', 'Supplier', 'vendors', { width: 210 }), money('committed', 'Committed', 50000, 2400000),
    derived(money('released', 'Released', 0, 0)), pct('fulfilled', 'Fulfilled', 5, 100), dt('to', 'Valid to', -20, 400), status(['On track', 'Behind', 'Completed'], [4, 2, 1])],
    derive: (r) => { r['released'] = r2(Number(r['committed']) * Number(r['fulfilled']) / 100); } }),
  consignOrder: () => ({ noun: 'consignment order', title: 'supplier', count: 24, cols: [
    id('CNO-', 'Consignment order'), txt('supplier', 'Owner (supplier)', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }), num('qty', 'Quantity', 10, 500),
    dt('date', 'Order date', -60, 0), dt('delivery', 'Expected', -5, 40), txt('warehouse', 'Warehouse', 'warehouses', { width: 170 }), status(['Open', 'Partially received', 'Received', 'Cancelled'], [3, 2, 4, 0.5])] }),
  ownership: () => ({ noun: 'ownership change', title: 'supplier', count: 22, cols: [
    id('OWN-', 'Ownership change'), txt('supplier', 'From owner (supplier)', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }), num('qty', 'Quantity', 1, 300),
    dt('date', 'Date', -60, 0), money('amount', 'Value', 200, 60000), status(['Draft', 'Posted', 'Invoiced'], [1, 3, 3])] }),
  txn: () => ({ noun: 'entry', title: 'supplier', count: 60, cols: [
    pat('id', 'Document', 'GRN-######', { type: 'id', width: 132, readonly: true }), dt('date', 'Date', -90, 0), pat('po', 'Purchase order', 'PO-######'),
    txt('supplier', 'Supplier', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 190 }), num('qty', 'Quantity', 1, 600), money('amount', 'Amount', 100, 90000),
    txt('user', 'Posted by', 'people', { width: 150 }), status(['Posted', 'Reversed'], [12, 1])] }),
  postingDoc: () => ({ noun: 'document', title: 'supplier', count: 50, cols: [
    pat('id', 'Document', 'DOC-######', { type: 'id', width: 132, readonly: true }), pat('po', 'Purchase order', 'PO-######'), txt('supplier', 'Supplier', 'vendors', { width: 210 }),
    dt('date', 'Posted', -90, 0), num('lines', 'Lines', 1, 15), money('amount', 'Amount', 300, 200000), txt('user', 'Posted by', 'people', { width: 150 }), status(['Posted', 'Printed', 'Sent'], [3, 2, 3])] }),
  ledger: () => ({ noun: 'posting', title: 'account', count: 60, cols: [
    pat('id', 'Voucher', 'PV-######', { type: 'id', width: 132, readonly: true }), pat('po', 'Purchase order', 'PO-######'), dt('date', 'Date', -90, 0),
    list('account', 'Ledger account', ['130100 Inventory – raw materials', '210100 Accounts payable', '220100 VAT payable', '510100 Cost of goods sold', '210300 Accrued liabilities'], { width: 230 }),
    money('debit', 'Debit', 0, 60000), money('credit', 'Credit', 0, 60000), list('postingType', 'Posting type', ['Product receipt', 'Purchase accrual', 'Vendor invoice', 'Purchase expenditure'], { width: 170 })] }),
  supplierRep: () => ({ noun: 'supplier', title: 'name', count: 18, cols: [
    pat('id', 'Supplier', 'SUP-######', { type: 'id', width: 132, readonly: true }), cyc('name', 'Supplier name', POOLS['vendors'], { width: 220 }), list('group', 'Supplier group', SUPPLIER_GROUPS, { width: 170 }),
    list('country', 'Country', COUNTRIES, { width: 180 }), pat('phone', 'Phone', '+971 4 ### ####'), txt('contact', 'Contact', 'people', { width: 160 }), status(SUPPLIER_STATUSES, [7, 1, 1.5])] }),
  supplierBank: () => ({ noun: 'bank account', title: 'supplier', count: 18, cols: [
    pat('id', 'Supplier', 'SUP-######', { type: 'id', width: 132, readonly: true }), cyc('supplier', 'Supplier', POOLS['vendors'], { width: 220 }),
    list('bank', 'Bank', ['Emirates Coastal Bank', 'Gulf Union Bank', 'Peninsula Trust', 'Oman Harbour Bank', 'Riyadh Merchant Bank'], { width: 190 }),
    pat('iban', 'IBAN (last digits)', '•••• ####'), txt('currency', 'Currency', 'currencies', { width: 100 }), dt('verified', 'Verified on', -400, 0), status(['Verified', 'Pending verification', 'Rejected'], [6, 1, 0.3])] }),
  supplierCert: () => ({ noun: 'certification', title: 'supplier', count: 30, cols: [
    id('CRT-', 'Certificate'), txt('supplier', 'Supplier', 'vendors', { width: 220 }), list('type', 'Certification type', ['ISO 9001', 'ISO 14001', 'ISO 45001', 'Halal', 'CE marking', 'Trade licence'], { width: 170 }),
    dt('issued', 'Issued', -900, -30), dt('expires', 'Expires', -30, 900), status(['Valid', 'Expiring', 'Expired'], [6, 1, 1])] }),
  categoryRep: () => ({ noun: 'category', title: 'category', count: 10, cols: [
    pat('id', 'Code', 'CAT-###', { type: 'id', width: 110, readonly: true }), cyc('category', 'Procurement category', CATEGORY_NAMES, { width: 200 }),
    list('parent', 'Parent', ['Direct procurement', 'Indirect procurement', 'Services'], { width: 170 }), num('suppliers', 'Suppliers', 1, 12),
    pat('commodity', 'Commodity code', '####.##'), money('spend', 'Spend (12 months)', 20000, 3200000)] }),
  supplierByCat: () => ({ noun: 'supplier', title: 'supplier', count: 36, cols: [
    pat('id', 'Line', 'SBC-####', { type: 'id', width: 110, readonly: true }), list('category', 'Procurement category', CATEGORY_NAMES, { width: 190 }), txt('supplier', 'Supplier', 'vendors', { width: 220 }),
    list('level', 'Approval', ['Approved', 'Preferred', 'Single source'], { width: 140 }), money('spend', 'Spend (12 months)', 5000, 900000)] }),
  openLines: () => ({ noun: 'open line', title: 'item', count: 60, cols: [
    pat('id', 'Purchase order', 'PO-######', { type: 'id', width: 132, readonly: true }), num('line', 'Line', 1, 12), txt('item', 'Item', 'items', { width: 200 }),
    txt('supplier', 'Supplier', 'vendors', { width: 210 }), dt('delivery', 'Delivery date', -30, 60), num('remaining', 'Remaining qty', 1, 500), money('amount', 'Open amount', 100, 80000),
    status(['On time', 'Late', 'Due this week'], [5, 2, 2])] }),
  stats: () => ({ noun: 'statistic', title: 'supplier', count: 30, cols: [
    pat('id', 'Line', 'STA-####', { type: 'id', width: 110, readonly: true }), txt('supplier', 'Supplier', 'vendors', { width: 210 }), txt('item', 'Item', 'items', { width: 200 }),
    num('orders', 'Orders', 1, 60), num('qty', 'Quantity', 10, 9000), money('amount', 'Purchase amount', 2000, 900000), pct('onTime', 'On-time delivery', 60, 100), pct('quality', 'Quality accepted', 80, 100)] }),
  quoteStats: () => ({ noun: 'quotation statistic', title: 'supplier', count: 30, cols: [
    pat('id', 'Quotation', 'RFQ-######', { type: 'id', width: 132, readonly: true }), txt('item', 'Item', 'items', { width: 200 }), txt('supplier', 'Supplier', 'vendors', { width: 210 }),
    money('quoted', 'Quoted price', 5, 2500), money('best', 'Best price', 5, 2500), derived(pct('variance', 'Above best', 0, 0)), num('leadTime', 'Lead time (days)', 3, 60), status(['Awarded', 'Not awarded'], [1, 2])],
    derive: (r) => { const q = Number(r['quoted']), b = Math.min(Number(r['best']), q); r['best'] = b; r['variance'] = b ? Math.round((q - b) / b * 1000) / 10 : 0; } }),
  savings: () => ({ noun: 'saving', title: 'category', count: 20, cols: [
    pat('id', 'Line', 'SAV-####', { type: 'id', width: 110, readonly: true }), list('category', 'Procurement category', CATEGORY_NAMES, { width: 190 }), txt('supplier', 'Supplier', 'vendors', { width: 210 }),
    money('baseline', 'Baseline', 10000, 900000), derived(money('actual', 'Actual', 0, 0)), derived(money('saving', 'Saving', 0, 0)), pct('pct', 'Saving %', -4, 18),
    list('type', 'Type of saving', ['Price reduction', 'Cost avoidance', 'Volume discount', 'Payment terms'], { width: 160 })],
    derive: (r) => { const b = Number(r['baseline']), p = Number(r['pct']); r['saving'] = r2(b * p / 100); r['actual'] = r2(b - Number(r['saving'])); } }),
  risk: () => ({ noun: 'risk assessment', title: 'supplier', count: 18, cols: [
    pat('id', 'Assessment', 'RSK-####', { type: 'id', width: 120, readonly: true }), cyc('supplier', 'Supplier', POOLS['vendors'], { width: 220 }), list('category', 'Category', CATEGORY_NAMES, { width: 170 }),
    num('score', 'Risk score', 8, 92), list('singleSource', 'Single source', ['No', 'No', 'Yes'], { width: 120 }), list('countryRisk', 'Country risk', ['Low', 'Low', 'Medium', 'High'], { width: 120 }),
    money('spend', 'Spend at risk', 5000, 900000), status(['Low', 'Medium', 'High'], [5, 3, 1])],
    derive: (r) => { const s = Number(r['score']); r['status'] = s >= 70 ? 'High' : s >= 40 ? 'Medium' : 'Low'; } }),
  prStats: () => ({ noun: 'statistic', title: 'department', count: 9, cols: [
    pat('id', 'Line', 'PRS-##', { type: 'id', width: 100, readonly: true }), cyc('department', 'Department', POOLS['departments'], { width: 170 }), num('requisitions', 'Requisitions', 4, 90),
    num('approved', 'Approved', 2, 70), num('rejected', 'Rejected', 0, 9), num('cycle', 'Avg approval (days)', 1, 9), money('amount', 'Amount', 10000, 900000)] }),
  prPoLog: () => ({ noun: 'log entry', title: 'requisition', count: 40, cols: [
    id('LOG-', 'Log'), pat('requisition', 'Requisition', 'PRQ-######'), pat('po', 'Purchase order', 'PO-######'), dt('date', 'Created on', -60, 0),
    txt('user', 'Created by', 'people', { width: 150 }), num('lines', 'Lines', 1, 12), status(['Created', 'Partially created', 'Failed'], [8, 1, 0.5])] }),
  poReport: () => ({ noun: 'purchase order', title: 'supplier', count: 50, cols: [
    pat('id', 'Purchase order', 'PO-######', { type: 'id', width: 132, readonly: true }), txt('supplier', 'Supplier', 'vendors', { width: 210 }), dt('date', 'Order date', -120, 0),
    list('category', 'Procurement category', CATEGORY_NAMES, { width: 170 }), txt('buyer', 'Buyer', 'people', { width: 150 }), money('amount', 'Amount', 500, 300000), status(PO_STATUSES, [1, 1, 1, 3, 2, 3, 4, 0.5])] }),
  task: () => ({ noun: 'task', title: 'supplier', count: 20, cols: [
    id('TSK-', 'Task'), pat('po', 'Purchase order', 'PO-######'), txt('supplier', 'Supplier', 'vendors', { width: 210 }), dt('due', 'Due', -5, 20),
    txt('owner', 'Assigned to', 'people', { width: 160 }), money('amount', 'Amount', 300, 120000), status(['Open', 'In progress', 'Done'], [3, 2, 2])] }),
};

/** Configuration code lists: sample codes and descriptions. */
const PROC_SETUP: Record<string, [string, string][]> = {
  'Procurement configuration': [['General', 'Default purchase order type: Purchase order'], ['Approvals', 'Workflow required for purchase orders over AED 25,000'], ['Receiving', 'Over-delivery tolerance 5%'], ['Matching', 'Three-way matching for stocked items'], ['Numbering', 'Purchase orders PO-######, requisitions PRQ-######'], ['Charges', 'Apply automatic charges on confirmation']],
  'Procurement Authorization process': [['PO-L1', 'Buyer up to AED 25,000'], ['PO-L2', 'Procurement manager up to AED 250,000'], ['PO-L3', 'Finance director above AED 250,000'], ['PR-L1', 'Line manager approves requisitions'], ['PR-L2', 'Budget owner over AED 50,000'], ['SUP-NEW', 'New supplier: procurement and finance']],
  'Supplier groups': SUPPLIER_GROUPS.map((g, i) => [`SG-${String(i + 1).padStart(2, '0')}`, g]),
  'Supplier reasons': [['HOLD-QA', 'On hold: quality issue'], ['HOLD-DOC', 'On hold: missing documents'], ['BLOCK-FRAUD', 'Blocked: suspected fraud'], ['INACT-NOUSE', 'Inactive: no purchases in 24 months'], ['REACT', 'Reactivated after review']],
  'Supplier evaluation criteria': [['QUAL', 'Quality of goods received'], ['OTD', 'On-time delivery'], ['PRICE', 'Price competitiveness'], ['RESP', 'Responsiveness'], ['ESG', 'Sustainability and compliance']],
  'Certification type': [['ISO9001', 'ISO 9001 Quality management'], ['ISO14001', 'ISO 14001 Environmental'], ['ISO45001', 'ISO 45001 Health and safety'], ['HALAL', 'Halal certificate'], ['CE', 'CE marking'], ['TL', 'Trade licence']],
  'Line of business': [['MANUF', 'Manufacturer'], ['DIST', 'Distributor'], ['SERV', 'Service provider'], ['CONTR', 'Contractor'], ['LOGI', 'Logistics provider']],
  'Supplier classification': [['STRAT', 'Strategic'], ['PREF', 'Preferred'], ['APPR', 'Approved'], ['TRANS', 'Transactional'], ['TEMP', 'Temporary']],
  'Supplier subtype classification': [['SME', 'Small and medium enterprise'], ['LOCAL', 'Local (in-country value)'], ['GOV', 'Government entity'], ['NONPROFIT', 'Non-profit'], ['INTL', 'International group']],
  'Information for Suppliers responding to POs': [['ACK', 'Acknowledge within 2 working days'], ['DATE', 'Confirm or propose delivery dates'], ['PRICE', 'Price changes need buyer approval'], ['DOCS', 'Attach packing list and certificate of origin']],
  'PO Supplier report format setup': [['PO-STD', 'Purchase order – standard A4'], ['PO-BIL', 'Purchase order – bilingual'], ['PO-SVC', 'Purchase order – services'], ['PO-EMAIL', 'Purchase order – email body']],
  'Purchase requisition permissions': [['SELF', 'Employees create requisitions for themselves'], ['DEPT', 'Managers create for their department'], ['ALL', 'Procurement creates for anyone'], ['VIEW', 'Finance can view all requisitions']],
  'Purchasing policies': [['POL-CAT', 'Catalog items must be ordered from catalogs'], ['POL-3Q', 'Three quotes above AED 50,000'], ['POL-PREF', 'Use preferred suppliers where available'], ['POL-PR', 'Requisition required before a purchase order']],
  'Trade agreement journal names': [['PPRICE', 'Purchase price'], ['PDISC', 'Purchase line discount'], ['PMULTI', 'Multiline discount'], ['PTOTAL', 'Total discount']],
  'Activate price/discount': [['PRICE-ITEM', 'Price by item and supplier'], ['PRICE-GRP', 'Price by item and supplier group'], ['DISC-LINE', 'Line discount by supplier'], ['DISC-TOTAL', 'Total discount by supplier']],
  'Attribute-based pricing details': [['CU-GRADE', 'Copper grade surcharge'], ['STEEL-IDX', 'Steel index adjustment'], ['FUEL', 'Fuel surcharge'], ['FX', 'Currency adjustment']],
  'Procurement catalogs': [['CAT-OFFICE', 'Office supplies catalog'], ['CAT-PPE', 'Safety and PPE catalog'], ['CAT-IT', 'IT hardware catalog'], ['CAT-MRO', 'Maintenance and spares catalog']],
  'Supplier catalogs': [['SC-DESERT', 'Desert Rose Office Supplies 2026'], ['SC-FALCON', 'Falcon Electrical Trading 2026'], ['SC-SILVER', 'Silverline IT Solutions Q4'], ['SC-ATLAS', 'Atlas Fasteners price list']],
  'External catalogs': [['EXT-PUNCH1', 'Punch-out: office supplies marketplace'], ['EXT-PUNCH2', 'Punch-out: industrial MRO store'], ['EXT-PUNCH3', 'Punch-out: IT hardware store']],
  'Charges code': [['FRT', 'Freight'], ['INS', 'Insurance'], ['DUTY', 'Customs duty'], ['HAND', 'Handling'], ['PACK', 'Packaging'], ['CLEAR', 'Clearing charges']],
  'Supplier charges group': [['SCG-LOCAL', 'Local suppliers: handling'], ['SCG-IMPORT', 'Import suppliers: freight, insurance, duty'], ['SCG-SERV', 'Service providers: none']],
  'Item charge groups': [['ICG-HEAVY', 'Heavy items: freight by weight'], ['ICG-HAZ', 'Hazardous: handling surcharge'], ['ICG-STD', 'Standard items']],
  'Automatic charges': [['AC-FRT', 'Freight 2% on import orders'], ['AC-INS', 'Insurance 0.5% on import orders'], ['AC-HAND', 'Handling AED 50 per order'], ['AC-DUTY', 'Customs duty 5% on imports']],
  'Terms of delivery': [['EXW', 'Ex works'], ['FCA', 'Free carrier'], ['FOB', 'Free on board'], ['CIF', 'Cost, insurance and freight'], ['DAP', 'Delivered at place'], ['DDP', 'Delivered duty paid']],
  'Modes of delivery': [['ROAD', 'Road freight'], ['SEA', 'Sea freight'], ['AIR', 'Air freight'], ['COURIER', 'Courier'], ['PICKUP', 'Customer pickup']],
  'Destination codes': [['FUJ', 'Fujairah plant'], ['JA', 'Jebel Ali DC'], ['MUS', 'Mussafah works'], ['SHJ', 'Sharjah hub']],
  'Purchase transport days': [['JA-FUJ', 'Jebel Ali → Fujairah: 1 day'], ['MCT-FUJ', 'Muscat → Fujairah: 2 days'], ['RUH-JA', 'Riyadh → Jebel Ali: 3 days'], ['SHA-JA', 'Shanghai → Jebel Ali: 21 days']],
  'Base of historic': [['LASTPO', 'Last purchase order price'], ['AVG12', 'Average price, last 12 months'], ['BUDGET', 'Budget price'], ['QUOTE', 'First quotation received']],
  'Commodity': [['COM-STEEL', 'Steel and metals'], ['COM-CABLE', 'Cables and wiring'], ['COM-PACK', 'Packaging materials'], ['COM-CHEM', 'Chemicals and lubricants'], ['COM-IT', 'IT equipment']],
  'Type of savings': [['PRICE', 'Price reduction'], ['AVOID', 'Cost avoidance'], ['VOLUME', 'Volume discount'], ['TERMS', 'Better payment terms']],
  'Reason of negative saving': [['MARKET', 'Market price increase'], ['URGENT', 'Urgent purchase'], ['SPEC', 'Specification change'], ['SINGLE', 'Single source']],
  'Product relationship types': [['SUBST', 'Substitute'], ['ACCESS', 'Accessory'], ['SPARE', 'Spare part'], ['BUNDLE', 'Bundle component']],
  'Solicitation type': [['RFQ', 'Request for quotation'], ['RFP', 'Request for proposal'], ['RFI', 'Request for information'], ['TENDER', 'Sealed tender']],
  'Scoring method': [['PRICE100', 'Price only'], ['PQ7030', 'Price 70% / quality 30%'], ['WEIGHTED', 'Weighted criteria'], ['PASSFAIL', 'Pass / fail then lowest price']],
  'Supplier reply status': [['PENDING', 'Awaiting reply'], ['REPLIED', 'Reply received'], ['DECLINED', 'Declined to quote'], ['LATE', 'Replied after deadline']],
  'Bidding guidance items': [['GUIDE-PRICE', 'Quote unit price excluding VAT'], ['GUIDE-LEAD', 'State lead time in days'], ['GUIDE-VALID', 'Quotation valid for 30 days'], ['GUIDE-DOCS', 'Attach technical data sheet']],
  'Purchase agreement classification': [['BLANKET', 'Blanket agreement'], ['FRAME', 'Framework agreement'], ['SERVICE', 'Service contract'], ['REBATE', 'Rebate agreement']],
  'Purchase requisition types': [['CONSUME', 'Consumption'], ['REPLEN', 'Replenishment'], ['CAPEX', 'Capital expenditure'], ['SERVICE', 'Services']],
  'Purchase pools': [['LOCAL', 'Local purchases'], ['IMPORT', 'Import purchases'], ['URGENT', 'Rush orders'], ['DIRECT', 'Direct delivery']],
  'Return action': [['CREDIT', 'Return for credit'], ['REPLACE', 'Return for replacement'], ['REPAIR', 'Return for repair'], ['SCRAP', 'Scrap at supplier']],
  'Confirming PO codes': [['VERBAL', 'Confirmed verbally'], ['EMAIL', 'Confirmed by email'], ['PORTAL', 'Confirmed on the supplier portal'], ['SIGNED', 'Signed copy received']],
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Procurement page list: [menu, sub-menu, page name, kind, options].
 * kind 'view:<page>' shows another page's records filtered (status list and/or "mine" field).
 */
type ProcEntry = [string, string | null, string, string, { id?: string; status?: string[]; mine?: string; icon?: string }?];
const PROC_ENTRIES: ProcEntry[] = [
  ['Purchase orders', null, 'My Purchase order', 'view:purchase-orders', { id: 'my-purchase-orders', mine: 'buyer', icon: 'user' }],
  ['Purchase orders', null, 'Draft purchase orders', 'view:purchase-orders', { status: ['Draft'], icon: 'edit' }],
  ['Purchase orders', null, 'InReview purchase orders', 'view:purchase-orders', { id: 'in-review-purchase-orders', status: ['In review'], icon: 'eye' }],
  ['Purchase orders', null, 'Approved purchase orders', 'view:purchase-orders', { status: ['Approved'], icon: 'check' }],
  ['Purchase orders', null, 'Confirm purchase orders', 'view:purchase-orders', { id: 'confirmed-purchase-orders', status: ['Confirmed'], icon: 'badge' }],
  ['Purchase orders', null, 'Cancelled purchase orders', 'view:purchase-orders', { status: ['Cancelled'], icon: 'x' }],
  ['Purchase orders', null, 'GRN purchase orders', 'view:purchase-orders', { status: ['Partially received', 'Received'], icon: 'truck' }],
  ['Purchase orders', 'Follow-up', 'Backorder purchase lines details', 'view:open-purchase-order-lines', { id: 'backorder-purchase-lines', status: ['Backordered'], icon: 'history' }],
  ['Purchase orders', 'Follow-up', 'Open purchase order lines', 'poLines'],
  ['Purchase orders', 'Planned purchase orders', 'Planned purchase orders', 'planned'],
  ['Purchase orders', 'Planned purchase orders', 'Planned purchase orders overdue', 'view:planned-purchase-orders', { id: 'planned-purchase-orders-overdue', status: ['Overdue'], icon: 'alert' }],
  ['Purchase orders', 'Receiving products', 'Product receipt', 'receipt', { id: 'product-receipts' }],
  ['Purchase orders', 'Receiving products', 'Product receipts not invoiced', 'view:product-receipts', { id: 'product-receipts-not-invoiced', status: ['Not invoiced'], icon: 'file' }],
  ['Purchase orders', 'Receiving products', 'Products received from consignment inventory', 'consignRecv', { id: 'consignment-receipts' }],
  ['Purchase requisitions', null, 'My Purchase requisitions', 'view:requisitions', { id: 'my-purchase-requisitions', mine: 'requester', icon: 'user' }],
  ['Purchase requisitions', 'Follow-up', 'Purchase requisitions assigned to me', 'view:requisitions', { id: 'requisitions-assigned-to-me', mine: 'approver', status: ['In review'], icon: 'user' }],
  ['Purchase requisitions', 'Follow-up', 'Purchase requisition details', 'prLines', { id: 'purchase-requisition-details' }],
  ['Purchase requisitions', 'Purchase requisition processing', 'Consolidation Purchase requisitions', 'prProcess', { id: 'consolidate-requisitions' }],
  ['Purchase requisitions', 'Purchase requisition processing', 'Release Purchase requisitions', 'prProcess', { id: 'release-requisitions' }],
  ['Purchase requisitions', 'Purchase requisition processing', 'Auto Release Purchase requisitions', 'prProcess', { id: 'auto-release-requisitions' }],
  ['Quotations', null, 'Open Quotations', 'view:rfqs', { id: 'open-quotations', status: ['Draft', 'Sent', 'Bids received'], icon: 'file' }],
  ['Quotations', 'Follow-up', 'Sent Quotations', 'view:rfqs', { id: 'sent-quotations', status: ['Sent'], icon: 'send' }],
  ['Quotations', 'Follow-up', 'Quotations follow-up', 'rfqFollow', { id: 'quotations-follow-up' }],
  ['Quotations', 'Follow-up', 'Quotations journals', 'rfqFollow', { id: 'quotations-journals' }],
  ['Quotations', 'Follow-up', 'Quotations Reminder', 'rfqFollow', { id: 'quotations-reminder' }],
  ['Quotations', 'Follow-up', 'Quotations Summary', 'quoteStats', { id: 'quotations-summary' }],
  ['Suppliers', null, 'Global Supplier', 'supplier', { id: 'global-suppliers', icon: 'building' }],
  ['Suppliers', null, 'Released Supplier', 'releasedSupplier', { id: 'released-suppliers', icon: 'building' }],
  ['Suppliers', null, 'Inactive Supplier', 'view:global-suppliers', { id: 'inactive-suppliers', status: ['Inactive'], icon: 'lock' }],
  ['Suppliers', 'Supplier/item relations', 'Approved Supplier vs item', 'relation', { id: 'approved-supplier-item' }],
  ['Suppliers', 'Supplier/item relations', 'Approved Supplier vs Category', 'relationCat', { id: 'approved-supplier-category' }],
  ['Suppliers', 'Supplier Portal', 'Supplier Onboarding', 'onboarding', { id: 'supplier-onboarding' }],
  ['Suppliers', 'Supplier Portal', 'Supplier Portal requests', 'portal', { id: 'supplier-portal-requests' }],
  ['Purchase agreements', null, 'Purchase agreement fulfillment', 'fulfillment', { id: 'agreement-fulfillment' }],
  ['Consignment', null, 'Consignment orders', 'consignOrder'],
  ['Consignment', null, 'Inventory ownership change', 'ownership'],
  ['Inquiries and reports', null, 'GRN Register', 'txn', { id: 'grn-register' }],
  ['Inquiries and reports', null, 'Transaction Receiving Register', 'txn', { id: 'receiving-register' }],
  ['Inquiries and reports', null, 'Global Transaction Receiving Register', 'txn', { id: 'global-receiving-register' }],
  ['Inquiries and reports', 'Order posting', 'Confirmation', 'postingDoc', { id: 'posting-confirmation' }],
  ['Inquiries and reports', 'Order posting', 'Product receipt', 'postingDoc', { id: 'posting-product-receipt' }],
  ['Inquiries and reports', 'Order posting', 'Receipts list', 'postingDoc', { id: 'posting-receipts-list' }],
  ['Inquiries and reports', 'Transaction reports', 'Purchase receiving log', 'txn', { id: 'purchase-receiving-log' }],
  ['Inquiries and reports', 'Transaction reports', 'Ledger posting for purchase orders', 'ledger', { id: 'po-ledger-posting' }],
  ['Inquiries and reports', 'Supplier reports', 'Suppliers', 'supplierRep', { id: 'report-suppliers' }],
  ['Inquiries and reports', 'Supplier reports', 'Supplier base data', 'supplierRep', { id: 'report-supplier-base-data' }],
  ['Inquiries and reports', 'Supplier reports', 'Supplier phone list', 'supplierRep', { id: 'report-supplier-phone-list' }],
  ['Inquiries and reports', 'Supplier reports', 'Supplier Bank Account Inquiry', 'supplierBank', { id: 'report-supplier-bank-accounts' }],
  ['Inquiries and reports', 'Supplier reports', 'Supplier certification inquiry', 'supplierCert', { id: 'report-supplier-certifications' }],
  ['Inquiries and reports', 'Supplier reports', 'Supplier detail report', 'supplierRep', { id: 'report-supplier-detail' }],
  ['Inquiries and reports', 'Procurement category reports', 'Categories', 'categoryRep', { id: 'report-categories' }],
  ['Inquiries and reports', 'Procurement category reports', 'Suppliers by category', 'supplierByCat', { id: 'report-suppliers-by-category' }],
  ['Inquiries and reports', 'Procurement category reports', 'Commodity codes by category', 'categoryRep', { id: 'report-commodity-codes' }],
  ['Inquiries and reports', 'Status', 'Open PO lines by delivery date report', 'openLines', { id: 'report-open-lines-by-date' }],
  ['Inquiries and reports', 'Status', 'Open PO lines by item report', 'openLines', { id: 'report-open-lines-by-item' }],
  ['Inquiries and reports', 'Status', 'Open PO lines by Supplier report', 'openLines', { id: 'report-open-lines-by-supplier' }],
  ['Inquiries and reports', 'Status', 'Open PO report', 'poReport', { id: 'report-open-po' }],
  ['Inquiries and reports', 'Status', 'Purchase agreement fulfillment report', 'fulfillment', { id: 'report-agreement-fulfillment' }],
  ['Inquiries and reports', 'Supplier statistics', 'Supplier/Item statistics', 'stats', { id: 'report-supplier-item-stats' }],
  ['Inquiries and reports', 'Supplier statistics', 'Item/Supplier statistics', 'stats', { id: 'report-item-supplier-stats' }],
  ['Inquiries and reports', 'Supplier statistics', 'Top Suppliers', 'stats', { id: 'report-top-suppliers' }],
  ['Inquiries and reports', 'Supplier statistics', 'Supplier Performance Report', 'stats', { id: 'report-supplier-performance' }],
  ['Inquiries and reports', 'Quotations statistics', 'Quotations item/Supplier', 'quoteStats', { id: 'report-quotes-item-supplier' }],
  ['Inquiries and reports', 'Quotations statistics', 'Quotations Supplier/item', 'quoteStats', { id: 'report-quotes-supplier-item' }],
  ['Inquiries and reports', 'Quotations statistics', 'Supplier performance', 'stats', { id: 'report-quote-supplier-performance' }],
  ['Inquiries and reports', 'Quotations statistics', 'Cost Comparison Report', 'quoteStats', { id: 'report-cost-comparison' }],
  ['Inquiries and reports', 'Purchase requisition statistics', 'Purchase requisition statistics', 'prStats', { id: 'report-requisition-stats' }],
  ['Inquiries and reports', 'Supply risk assessment', 'Supply risk assessment', 'risk', { id: 'report-supply-risk' }],
  ['Inquiries and reports', 'Supply risk assessment', 'Purchase order report', 'poReport', { id: 'report-purchase-orders' }],
  ['Inquiries and reports', 'Supply risk assessment', 'Savings Report', 'savings', { id: 'report-savings' }],
  ['Inquiries and reports', 'Supply risk assessment', 'Purchase Requisition Analyze', 'prStats', { id: 'report-requisition-analysis' }],
  ['Inquiries and reports', 'Supply risk assessment', 'Purchase requisition details', 'prLines', { id: 'report-requisition-details' }],
  ['Inquiries and reports', 'Supply risk assessment', 'PR to PO creation logs', 'prPoLog', { id: 'report-pr-to-po-log' }],
  ['Tasks', null, 'Finalize purchase orders', 'task', { id: 'finalize-purchase-orders', icon: 'check' }],
  ['Tasks', null, 'Create direct delivery', 'task', { id: 'create-direct-delivery', icon: 'truck' }],
  ['Tasks', null, 'Create rush orders', 'task', { id: 'create-rush-orders', icon: 'alert' }],
  ...([
    [null, ['Procurement configuration', 'Procurement Authorization process']],
    ['Suppliers', ['Supplier groups', 'Supplier reasons', 'Supplier evaluation criteria', 'Certification type', 'Line of business', 'Supplier classification', 'Supplier subtype classification']],
    ['Supplier collaboration', ['Information for Suppliers responding to POs', 'PO Supplier report format setup']],
    ['Policies', ['Purchase requisition permissions', 'Purchasing policies']],
    ['Prices and discounts', ['Trade agreement journal names', 'Activate price/discount', 'Attribute-based pricing details']],
    ['Catalogs', ['Procurement catalogs', 'Supplier catalogs', 'External catalogs']],
    ['Charges', ['Charges code', 'Supplier charges group', 'Item charge groups', 'Automatic charges']],
    ['Distribution', ['Terms of delivery', 'Modes of delivery', 'Destination codes', 'Purchase transport days']],
    ['Savings report form setup', ['Base of historic', 'Commodity', 'Type of savings', 'Reason of negative saving', 'Product relationship types']],
    ['Quotations', ['Solicitation type', 'Scoring method', 'Supplier reply status', 'Bidding guidance items', 'Purchase agreement classification', 'Purchase requisition types']],
    ['Purchase orders', ['Purchase pools', 'Return action', 'Confirming PO codes']],
  ] as [string | null, string[]][]).flatMap(([sub, names]) => names.map((n): ProcEntry => ['Configuration', sub, n, 'setup', { id: 'setup-' + slug(n), icon: 'settings' }])),
];

/** Builds the procurement pages in menu order: the four core pages first, then every entry above (views may point at pages listed after them). */
function procurementPages(core: PageDef[]): PageDef[] {
  const byId = new Map(core.map((p) => [p.id, p]));
  const make = ([menu, sub, name, kind, o = {}]: ProcEntry): PageDef | null => {
    const at = { group: menu, ...(sub ? { subgroup: sub } : {}), icon: o.icon };
    const pid = o.id ?? slug(name);
    if (kind.startsWith('view:')) return null;
    if (kind === 'setup') {
      const rows = PROC_SETUP[name] ?? [['CODE-01', name]];
      return {
        id: pid, name, noun: 'setting', ...at, count: rows.length, titleKey: 'description',
        columns: [cyc('code', 'Code', rows.map((r) => r[0]), { width: 170, required: true }), cyc('description', 'Description', rows.map((r) => r[1]), { width: 340, required: true }), status(['Active', 'Inactive'], [9, 1])],
      };
    }
    const k = PROC_KINDS[kind]();
    return { id: pid, name, noun: k.noun, ...at, count: k.count, titleKey: k.title, columns: k.cols, derive: k.derive };
  };
  const built = PROC_ENTRIES.map((e) => { const pg = make(e); if (pg) byId.set(pg.id, pg); return pg; });
  return [...core, ...PROC_ENTRIES.map(([menu, sub, name, kind, o = {}], i) => {
    if (built[i]) return built[i]!;
    const src = byId.get(kind.slice(5))!;
    return { id: o.id ?? slug(name), name, noun: src.noun, group: menu, ...(sub ? { subgroup: sub } : {}), icon: o.icon, count: 0, titleKey: src.titleKey, columns: src.columns, view: { page: src.id, status: o.status, mine: o.mine } } as PageDef;
  })];
}

export const MODULES: ModuleDef[] = [
  {
    id: 'accounts-payable', name: 'Accounts payable', icon: 'invoice-out',
    summary: 'Vendors, invoices and outgoing payments.',
    // By design this module has no workspace page; it opens straight into its first list.
    pages: [
      {
        id: 'vendor-invoices', name: 'Vendor invoices', noun: 'vendor invoice', group: 'Transactions', count: 168, titleKey: 'vendor',
        columns: [
          id('VINV-', 'Invoice'), txt('vendor', 'Vendor', 'vendors', { required: true, width: 220 }),
          pat('vendorRef', 'Vendor reference', 'INV-#####'), dt('date', 'Invoice date', -95, 0, { required: true }),
          derived(dt('due', 'Due date', 0, 0)), money('amount', 'Amount', 850, 185000, { required: true }),
          list('currency', 'Currency', ['AED', 'USD', 'EUR'], { width: 96 }), pat('po', 'Purchase order', 'PO-######', { section: 'References' }),
          status(['Draft', 'Pending approval', 'Approved', 'Posted', 'Rejected'], [2, 3, 3, 6, 1]),
        ],
        derive: due('date', 'due', 30),
      },
      {
        id: 'vendors', name: 'Vendors', noun: 'vendor', group: 'Masters', count: 18, titleKey: 'name',
        columns: [
          id('V-', 'Vendor account'), cyc('name', 'Name', [], { required: true, width: 230 }),
          list('group', 'Vendor group', ['Raw materials', 'Services', 'Logistics', 'Utilities', 'Capital goods']),
          txt('city', 'City', 'cities', { width: 130, section: 'Address' }), list('currency', 'Currency', ['AED', 'USD', 'EUR'], { width: 96 }),
          list('terms', 'Payment terms', ['Net 15', 'Net 30', 'Net 45', 'Net 60'], { width: 128 }),
          money('balance', 'Balance', 0, 420000), pat('trn', 'Tax registration', '100###########3', { section: 'Tax', hidden: true }),
          status(['Active', 'On hold', 'Blocked'], [8, 1, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = VENDOR_NAMES[i % VENDOR_NAMES.length]; },
      },
      {
        id: 'vendor-payments', name: 'Vendor payments', noun: 'vendor payment', group: 'Transactions', count: 96, titleKey: 'vendor',
        columns: [
          id('VPAY-', 'Payment'), txt('vendor', 'Vendor', 'vendors', { required: true, width: 220 }),
          dt('date', 'Payment date', -80, 10, { required: true }), list('method', 'Method', ['Bank transfer', 'Cheque', 'Corporate card']),
          txt('bank', 'Bank account', 'banks', { width: 210 }), money('amount', 'Amount', 1200, 160000, { required: true }),
          status(['Draft', 'Approved', 'Sent', 'Reconciled'], [2, 2, 3, 5]),
        ],
      },
    ],
  },
  {
    id: 'accounts-receivable', name: 'Accounts receivable', icon: 'invoice-in',
    summary: 'Customers, invoicing and incoming receipts.',
    pages: [
      {
        id: 'customer-invoices', name: 'Customer invoices', noun: 'customer invoice', group: 'Transactions', count: 184, titleKey: 'customer',
        columns: [
          id('CINV-', 'Invoice'), txt('customer', 'Customer', 'customers', { required: true, width: 220 }),
          dt('date', 'Invoice date', -110, 0, { required: true }), derived(dt('due', 'Due date', 0, 0)),
          money('amount', 'Amount', 1500, 240000, { required: true }), money('open', 'Open balance', 0, 0, { readonly: true }),
          derived(num('overdue', 'Days overdue', 0, 0)),
          status(['Open', 'Partially paid', 'Paid', 'Overdue']),
        ],
        derive: (r, rng) => {
          due('date', 'due', 30)(r);
          const late = daysBetween(String(r['due']), TODAY);
          const paid = rng() < 0.42;
          if (paid) { r['status'] = 'Paid'; r['open'] = 0; r['overdue'] = 0; return; }
          const partial = rng() < 0.25;
          r['open'] = r2(Number(r['amount']) * (partial ? 0.3 + rng() * 0.5 : 1));
          r['overdue'] = Math.max(0, late);
          r['status'] = late > 0 ? 'Overdue' : partial ? 'Partially paid' : 'Open';
        },
      },
      {
        id: 'customers', name: 'Customers', noun: 'customer', group: 'Masters', count: 18, titleKey: 'name',
        columns: [
          id('C-', 'Customer account'), cyc('name', 'Name', [], { required: true, width: 230 }),
          list('group', 'Customer group', ['Retail', 'Wholesale', 'Hospitality', 'Construction', 'Healthcare']),
          txt('city', 'City', 'cities', { width: 130, section: 'Address' }), money('limit', 'Credit limit', 50000, 900000),
          money('balance', 'Balance', 0, 650000), list('terms', 'Payment terms', ['Net 15', 'Net 30', 'Net 45', 'Net 60'], { width: 128 }),
          status(['Active', 'On hold', 'Blocked'], [8, 1, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = CUSTOMER_NAMES[i % CUSTOMER_NAMES.length]; },
      },
      {
        id: 'customer-payments', name: 'Customer payments', noun: 'customer payment', group: 'Transactions', count: 120, titleKey: 'customer',
        columns: [
          id('RCPT-', 'Receipt'), txt('customer', 'Customer', 'customers', { required: true, width: 220 }),
          dt('date', 'Receipt date', -90, 0, { required: true }), list('method', 'Method', ['Bank transfer', 'Cheque', 'Card', 'Direct debit']),
          txt('bank', 'Deposit account', 'banks', { width: 210 }), money('amount', 'Amount', 900, 180000, { required: true }),
          status(['Unapplied', 'Applied', 'Reversed'], [2, 7, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Customer invoicing',
      kpis: [
        { label: 'Open receivables', page: 'customer-invoices', agg: 'sum', field: 'open', fmt: 'money' },
        { label: 'Overdue invoices', page: 'customer-invoices', agg: 'count', where: { field: 'status', in: ['Overdue'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Unapplied receipts', page: 'customer-payments', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Unapplied'] }, fmt: 'money', goodWhen: 'down' },
        { label: 'Active customers', page: 'customers', agg: 'count', where: { field: 'status', in: ['Active'] }, fmt: 'number' },
      ],
      trend: { page: 'customer-invoices', date: 'date', value: 'amount', label: 'Invoiced amount' },
      breakdown: { page: 'customer-invoices', field: 'status', label: 'Invoices by status' },
      actions: { page: 'customer-invoices', field: 'status', in: ['Overdue'], label: 'Overdue invoices' },
    },
  },
  {
    id: 'asset-management', name: 'Asset Management', icon: 'asset',
    summary: 'Physical assets, maintenance plans and work orders.',
    pages: [
      {
        id: 'assets', name: 'Assets', noun: 'asset', group: 'Masters', count: 42, titleKey: 'name',
        columns: [
          id('FA-', 'Asset'), txt('name', 'Name', 'assets', { required: true, width: 210 }),
          list('group', 'Asset group', ['Machinery', 'Vehicles', 'IT equipment', 'Buildings', 'Furniture']),
          txt('site', 'Site', 'sites', { width: 150 }), dt('acquired', 'Acquired', -2200, -60, { section: 'Financials' }),
          money('cost', 'Acquisition cost', 8000, 950000), money('nbv', 'Net book value', 0, 0, { readonly: true }),
          status(['In service', 'Under maintenance', 'Idle', 'Disposed'], [7, 2, 1, 0.5]),
        ],
        derive: (r, rng) => { r['nbv'] = r2(Number(r['cost']) * (0.25 + rng() * 0.7)); },
      },
      {
        id: 'work-orders', name: 'Work orders', noun: 'work order', group: 'Transactions', count: 110, titleKey: 'asset',
        columns: [
          id('WO-', 'Work order'), txt('asset', 'Asset', 'assets', { required: true, width: 200 }),
          list('type', 'Type', ['Corrective', 'Preventive', 'Inspection']), st('priority', 'Priority', ['Low', 'Medium', 'High', 'Critical'], [3, 4, 2, 1]),
          dt('scheduled', 'Scheduled', -40, 30, { required: true }), txt('technician', 'Technician', 'people', { width: 160 }),
          money('estimate', 'Estimated cost', 300, 42000), status(['Planned', 'Released', 'In progress', 'Completed', 'Cancelled'], [3, 2, 3, 5, 0.5]),
        ],
      },
      {
        id: 'maintenance-plans', name: 'Maintenance plans', noun: 'maintenance plan', group: 'Setup', count: 36, titleKey: 'name',
        columns: [
          id('MP-', 'Plan'), list('name', 'Name', ['Lubrication round', 'Vibration analysis', 'Filter replacement', 'Safety inspection', 'Calibration', 'Belt and chain check'], { width: 200 }),
          txt('asset', 'Asset', 'assets', { width: 200 }), list('frequency', 'Frequency', ['Weekly', 'Monthly', 'Quarterly', 'Annually']),
          dt('next', 'Next due', -10, 90), status(['Active', 'Paused'], [9, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Asset maintenance',
      kpis: [
        { label: 'Open work orders', page: 'work-orders', agg: 'count', where: { field: 'status', in: ['Planned', 'Released', 'In progress'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Critical priority', page: 'work-orders', agg: 'count', where: { field: 'priority', in: ['Critical'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Assets in service', page: 'assets', agg: 'count', where: { field: 'status', in: ['In service'] }, fmt: 'number' },
        { label: 'Net book value', page: 'assets', agg: 'sum', field: 'nbv', fmt: 'money' },
      ],
      trend: { page: 'work-orders', date: 'scheduled', value: 'estimate', label: 'Maintenance spend' },
      breakdown: { page: 'work-orders', field: 'status', label: 'Work orders by status' },
      actions: { page: 'work-orders', field: 'priority', in: ['Critical', 'High'], label: 'High-priority work' },
    },
  },
  {
    id: 'business-intelligence', name: 'Business Intelligence', icon: 'chart',
    summary: 'Reports, KPI definitions and scheduled deliveries.',
    pages: [
      {
        id: 'reports', name: 'Report catalog', noun: 'report', group: 'Masters', count: 32, titleKey: 'name',
        columns: [
          id('RPT-', 'Report'), list('name', 'Name', ['Profit and loss by site', 'Cash flow forecast', 'Inventory aging', 'Sales by region', 'Vendor spend analysis', 'Headcount and turnover', 'Production yield', 'Customer profitability', 'Budget vs actual', 'Fleet cost per km'], { width: 230 }),
          list('area', 'Area', ['Finance', 'Supply chain', 'Sales', 'Human resources', 'Operations']), txt('owner', 'Owner', 'people', { width: 160 }),
          dt('refreshed', 'Last refreshed', -6, 0), num('views', 'Views (30 days)', 4, 1800), status(['Published', 'Draft', 'Archived'], [7, 2, 1]),
        ],
      },
      {
        id: 'kpi-definitions', name: 'KPI definitions', noun: 'KPI', group: 'Setup', count: 24, titleKey: 'name',
        columns: [
          id('KPI-', 'KPI'), list('name', 'Name', ['Days sales outstanding', 'Days payable outstanding', 'Inventory turns', 'On-time delivery', 'Gross margin', 'First pass yield', 'Fleet utilization', 'Employee turnover'], { width: 220 }),
          list('area', 'Area', ['Finance', 'Supply chain', 'Sales', 'Human resources', 'Operations']), pct('target', 'Target', 60, 98), pct('actual', 'Actual', 45, 100),
          status(['On track', 'At risk', 'Off track'], [6, 3, 1]),
        ],
        derive: (r) => { const g = Number(r['actual']) - Number(r['target']); r['status'] = g >= 0 ? 'On track' : g > -8 ? 'At risk' : 'Off track'; },
      },
      {
        id: 'scheduled-deliveries', name: 'Scheduled deliveries', noun: 'schedule', group: 'Setup', count: 28, titleKey: 'report',
        columns: [
          id('SCH-', 'Schedule'), list('report', 'Report', ['Profit and loss by site', 'Cash flow forecast', 'Inventory aging', 'Sales by region', 'Budget vs actual'], { width: 220 }),
          list('frequency', 'Frequency', ['Daily', 'Weekly', 'Monthly']), num('recipients', 'Recipients', 1, 25), dt('next', 'Next run', 0, 14),
          status(['Active', 'Paused', 'Failed'], [8, 1, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Analytics hub',
      kpis: [
        { label: 'Published reports', page: 'reports', agg: 'count', where: { field: 'status', in: ['Published'] }, fmt: 'number' },
        { label: 'Report views (30 days)', page: 'reports', agg: 'sum', field: 'views', fmt: 'number' },
        { label: 'KPIs off track', page: 'kpi-definitions', agg: 'count', where: { field: 'status', in: ['Off track'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Failed deliveries', page: 'scheduled-deliveries', agg: 'count', where: { field: 'status', in: ['Failed'] }, fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'reports', date: 'refreshed', value: 'views', label: 'Report views' },
      breakdown: { page: 'kpi-definitions', field: 'status', label: 'KPIs by status' },
      actions: { page: 'kpi-definitions', field: 'status', in: ['Off track', 'At risk'], label: 'KPIs needing attention' },
    },
  },
  {
    id: 'cash-and-bank', name: 'Cash and bank', icon: 'bank',
    summary: 'Bank accounts, statements, reconciliation and cash forecast.',
    pages: [
      {
        id: 'bank-accounts', name: 'Bank accounts', noun: 'bank account', group: 'Masters', count: 5, titleKey: 'name',
        columns: [
          id('BA-', 'Bank account'), cyc('name', 'Name', [], { width: 230 }), pat('iban', 'IBAN', 'AE## 0### #### #### #### ###', { width: 240 }),
          list('currency', 'Currency', ['AED', 'USD'], { width: 96 }), money('balance', 'Balance', 120000, 9800000), status(['Active', 'Inactive'], [9, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = BANKS[i % BANKS.length]; r['currency'] = BANKS[i % BANKS.length].includes('USD') ? 'USD' : 'AED'; },
      },
      {
        id: 'bank-transactions', name: 'Bank reconciliation', noun: 'bank transaction', group: 'Transactions', count: 150, titleKey: 'description',
        columns: [
          id('BTX-', 'Transaction'), txt('bank', 'Bank account', 'banks', { width: 210 }), dt('date', 'Booking date', -45, 0),
          list('description', 'Description', ['Customer receipt', 'Vendor payment', 'Payroll transfer', 'Bank charges', 'VAT payment', 'Card settlement', 'Inter-company transfer'], { width: 190 }),
          money('amount', 'Amount', 120, 220000), status(['Unmatched', 'Suggested match', 'Matched'], [3, 2, 6]),
        ],
      },
      {
        id: 'bank-statements', name: 'Bank statements', noun: 'bank statement', group: 'Inquiries', count: 40, titleKey: 'bank',
        columns: [
          id('STMT-', 'Statement'), txt('bank', 'Bank account', 'banks', { width: 210 }), dt('date', 'Statement date', -120, 0),
          money('opening', 'Opening balance', 200000, 6000000), money('closing', 'Closing balance', 200000, 6000000), num('lines', 'Lines', 12, 380),
          status(['Imported', 'Reconciling', 'Reconciled'], [2, 2, 6]),
        ],
      },
      {
        id: 'cash-forecast', name: 'Cash forecast', noun: 'forecast line', group: 'Inquiries', count: 60, titleKey: 'source',
        columns: [
          id('CF-', 'Forecast line'), dt('date', 'Expected date', -10, 90), list('source', 'Source', ['Customer receipts', 'Vendor payments', 'Payroll', 'Tax', 'Capital expenditure', 'Loan repayment'], { width: 180 }),
          money('inflow', 'Inflow', 0, 900000), money('outflow', 'Outflow', 0, 700000), status(['Forecast', 'Committed', 'Actual'], [5, 3, 2]),
        ],
        derive: (r) => { if (r['source'] === 'Customer receipts') r['outflow'] = 0; else r['inflow'] = 0; },
      },
    ],
    workspace: {
      name: 'Cash overview',
      kpis: [
        { label: 'Cash position', page: 'bank-accounts', agg: 'sum', field: 'balance', fmt: 'money' },
        { label: 'Unmatched transactions', page: 'bank-transactions', agg: 'count', where: { field: 'status', in: ['Unmatched'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Forecast inflow', page: 'cash-forecast', agg: 'sum', field: 'inflow', fmt: 'money' },
        { label: 'Forecast outflow', page: 'cash-forecast', agg: 'sum', field: 'outflow', fmt: 'money', goodWhen: 'down' },
      ],
      trend: { page: 'bank-transactions', date: 'date', value: 'amount', label: 'Bank movement' },
      breakdown: { page: 'bank-transactions', field: 'status', label: 'Reconciliation status' },
      actions: { page: 'bank-transactions', field: 'status', in: ['Unmatched'], label: 'Unmatched transactions' },
    },
  },
  {
    id: 'credit-and-collections', name: 'Credit and collections', icon: 'shield',
    summary: 'Credit limits, holds and collection cases.',
    pages: [
      {
        id: 'collection-cases', name: 'Collection cases', noun: 'collection case', group: 'Transactions', count: 72, titleKey: 'customer',
        columns: [
          id('COL-', 'Case'), txt('customer', 'Customer', 'customers', { width: 220, required: true }), money('overdueAmount', 'Overdue amount', 2000, 260000),
          num('days', 'Days overdue', 1, 140), txt('collector', 'Collector', 'people', { width: 160 }), dt('next', 'Next action', -5, 14),
          status(['New', 'Contacted', 'Promise to pay', 'Escalated', 'Closed'], [2, 3, 2, 1, 3]),
        ],
      },
      {
        id: 'credit-holds', name: 'Credit holds', noun: 'credit hold', group: 'Transactions', count: 30, titleKey: 'customer',
        columns: [
          id('HLD-', 'Hold'), txt('customer', 'Customer', 'customers', { width: 220 }), pat('order', 'Sales order', 'SO-######'),
          money('orderAmount', 'Order amount', 4000, 310000), list('reason', 'Reason', ['Over credit limit', 'Overdue balance', 'Manual hold'], { width: 170 }),
          dt('date', 'Placed on', -30, 0), status(['On hold', 'Released'], [6, 4]),
        ],
      },
      {
        id: 'credit-reviews', name: 'Credit limit reviews', noun: 'credit review', group: 'Transactions', count: 26, titleKey: 'customer',
        columns: [
          id('CRV-', 'Review'), txt('customer', 'Customer', 'customers', { width: 220 }), money('current', 'Current limit', 50000, 600000),
          money('requested', 'Requested limit', 80000, 900000), num('risk', 'Risk score', 8, 95), dt('date', 'Submitted', -40, 0),
          status(['Submitted', 'Under review', 'Approved', 'Rejected'], [2, 2, 4, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Collections',
      kpis: [
        { label: 'Amount in collection', page: 'collection-cases', agg: 'sum', field: 'overdueAmount', where: { field: 'status', in: ['New', 'Contacted', 'Promise to pay', 'Escalated'] }, fmt: 'money', goodWhen: 'down' },
        { label: 'Escalated cases', page: 'collection-cases', agg: 'count', where: { field: 'status', in: ['Escalated'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Orders on hold', page: 'credit-holds', agg: 'count', where: { field: 'status', in: ['On hold'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Average days overdue', page: 'collection-cases', agg: 'avg', field: 'days', fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'credit-holds', date: 'date', value: 'orderAmount', label: 'Order value on hold' },
      breakdown: { page: 'collection-cases', field: 'status', label: 'Cases by status' },
      actions: { page: 'collection-cases', field: 'status', in: ['Escalated', 'New'], label: 'Cases to work today' },
    },
  },
  {
    id: 'fleet-management', name: 'Fleet management', icon: 'truck',
    summary: 'Vehicles, trips, fuel and servicing.',
    pages: [
      {
        id: 'vehicles', name: 'Vehicles', noun: 'vehicle', group: 'Masters', count: 38, titleKey: 'plate',
        columns: [
          id('VEH-', 'Vehicle'), pat('plate', 'Plate', 'F #####', { width: 110, required: true }), txt('model', 'Model', 'vehicles', { width: 180 }),
          txt('driver', 'Assigned driver', 'people', { width: 160 }), num('odometer', 'Odometer (km)', 4200, 410000, { width: 128 }),
          dt('service', 'Next service', -8, 75), status(['Available', 'On trip', 'In workshop', 'Out of service'], [4, 4, 1, 0.5]),
        ],
      },
      {
        id: 'trips', name: 'Trips', noun: 'trip', group: 'Transactions', count: 140, titleKey: 'route',
        columns: [
          id('TRP-', 'Trip'), pat('vehicle', 'Vehicle', 'VEH-#####'), txt('driver', 'Driver', 'people', { width: 160 }), txt('route', 'Route', 'routes', { width: 200 }),
          dt('date', 'Departure', -30, 7), num('distance', 'Distance (km)', 30, 420), money('cost', 'Trip cost', 80, 2400),
          status(['Scheduled', 'In transit', 'Delivered', 'Delayed'], [2, 2, 6, 1]),
        ],
      },
      {
        id: 'fuel-logs', name: 'Fuel logs', noun: 'fuel log', group: 'Transactions', count: 160, titleKey: 'vehicle',
        columns: [
          id('FUEL-', 'Entry'), pat('vehicle', 'Vehicle', 'VEH-#####'), dt('date', 'Date', -60, 0), num('litres', 'Litres', 20, 380),
          money('cost', 'Cost', 60, 1300), list('station', 'Station', ['Fujairah Port station', 'Jebel Ali Gate 4', 'Mussafah M-12', 'Sharjah E311']),
          status(['Verified', 'Pending', 'Flagged'], [7, 2, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Fleet operations',
      kpis: [
        { label: 'Vehicles on trip', page: 'vehicles', agg: 'count', where: { field: 'status', in: ['On trip'] }, fmt: 'number' },
        { label: 'In workshop', page: 'vehicles', agg: 'count', where: { field: 'status', in: ['In workshop', 'Out of service'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Delayed trips', page: 'trips', agg: 'count', where: { field: 'status', in: ['Delayed'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Fuel spend (60 days)', page: 'fuel-logs', agg: 'sum', field: 'cost', fmt: 'money', goodWhen: 'down' },
      ],
      trend: { page: 'fuel-logs', date: 'date', value: 'cost', label: 'Fuel spend' },
      breakdown: { page: 'trips', field: 'status', label: 'Trips by status' },
      actions: { page: 'fuel-logs', field: 'status', in: ['Flagged'], label: 'Flagged fuel entries' },
    },
  },
  {
    id: 'general-ledger', name: 'General Ledger', icon: 'ledger',
    summary: 'Chart of accounts, journals, trial balance and period close.',
    pages: [
      {
        id: 'journals', name: 'General journals', noun: 'journal', group: 'Transactions', count: 120, titleKey: 'description',
        columns: [
          id('JRN-', 'Journal'), list('description', 'Description', ['Monthly accruals', 'Depreciation run', 'Prepaid amortization', 'Payroll allocation', 'FX revaluation', 'Inter-company recharge', 'Inventory adjustment', 'Bank charges'], { width: 210, required: true }),
          list('type', 'Journal type', ['Daily', 'Accrual', 'Allocation', 'Revaluation']), dt('date', 'Posting date', -75, 0, { required: true }),
          money('debit', 'Total debit', 500, 640000), num('lines', 'Lines', 2, 140), txt('preparer', 'Prepared by', 'people', { width: 160 }),
          status(['Draft', 'In review', 'Posted'], [2, 2, 6]),
        ],
      },
      {
        id: 'main-accounts', name: 'Chart of accounts', noun: 'main account', group: 'Masters', count: COA.length, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Main account', type: 'id', gen: { k: 'derived' }, width: 120, readonly: true },
          derived(txt('name', 'Name', 'items', { width: 240 })), derived(list('type', 'Account type', ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'])),
          money('balance', 'Balance', 10000, 4800000), status(['Active', 'Locked'], [9, 1]),
        ],
        derive: (r, _rng, i) => { const [n, name, t] = COA[i]; r['id'] = n; r['name'] = name; r['type'] = t; },
      },
      {
        id: 'trial-balance', name: 'Trial balance', noun: 'balance line', group: 'Inquiries', count: COA.length, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Main account', type: 'id', gen: { k: 'derived' }, width: 120, readonly: true },
          derived(txt('name', 'Name', 'items', { width: 240 })), money('opening', 'Opening', 0, 3000000), money('debit', 'Debit', 0, 900000),
          money('credit', 'Credit', 0, 900000), money('closing', 'Closing', 0, 0, { readonly: true }),
        ],
        derive: (r, _rng, i) => {
          const [n, name] = COA[i]; r['id'] = n; r['name'] = name;
          r['closing'] = r2(Number(r['opening']) + Number(r['debit']) - Number(r['credit']));
        },
      },
      {
        id: 'fiscal-periods', name: 'Fiscal periods', noun: 'period', group: 'Setup', count: 12, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Period', type: 'id', gen: { k: 'derived' }, width: 110, readonly: true },
          derived(txt('name', 'Name', 'items', { width: 160 })), derived(dt('start', 'Start date', 0, 0)), derived(dt('end', 'End date', 0, 0)),
          num('journals', 'Journals posted', 40, 260), status(['Open', 'On hold', 'Closed']),
        ],
        derive: (r, _rng, i) => {
          r['id'] = `2026-P${String(i + 1).padStart(2, '0')}`; r['name'] = `${MONTHS[i]} 2026`;
          r['start'] = iso(new Date(2026, i, 1)); r['end'] = iso(new Date(2026, i + 1, 0));
          r['status'] = i < 8 ? 'Closed' : i === 8 ? 'On hold' : 'Open';
          if (i > 9) r['journals'] = 0;
        },
      },
    ],
    workspace: {
      name: 'Financial period close',
      kpis: [
        { label: 'Journals awaiting review', page: 'journals', agg: 'count', where: { field: 'status', in: ['In review'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Draft journals', page: 'journals', agg: 'count', where: { field: 'status', in: ['Draft'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Posted this quarter', page: 'journals', agg: 'sum', field: 'debit', where: { field: 'status', in: ['Posted'] }, fmt: 'money' },
        { label: 'Open periods', page: 'fiscal-periods', agg: 'count', where: { field: 'status', in: ['Open', 'On hold'] }, fmt: 'number' },
      ],
      trend: { page: 'journals', date: 'date', value: 'debit', label: 'Posted journal value' },
      breakdown: { page: 'journals', field: 'status', label: 'Journals by status' },
      actions: { page: 'journals', field: 'status', in: ['In review'], label: 'Journals awaiting review' },
    },
  },
  {
    id: 'human-resources', name: 'Human resources', icon: 'people',
    summary: 'Employees, positions, leave and payroll.',
    pages: [
      {
        id: 'employees', name: 'Employees', noun: 'employee', group: 'Masters', count: 120, titleKey: 'name',
        columns: [
          id('EMP-', 'Personnel number'), txt('name', 'Name', 'people', { width: 190, required: true }), txt('department', 'Department', 'departments', { width: 150 }),
          txt('title', 'Job title', 'jobTitles', { width: 180 }), dt('hired', 'Hire date', -3600, -10), txt('location', 'Location', 'sites', { width: 150 }),
          pat('email', 'Work email', 'user#####@sis-infinity.ae', { section: 'Contact', hidden: true, width: 220 }),
          status(['Active', 'On leave', 'Probation', 'Terminated'], [8, 1, 1, 0.4]),
        ],
      },
      {
        id: 'leave-requests', name: 'Leave requests', noun: 'leave request', group: 'Transactions', count: 90, titleKey: 'employee',
        columns: [
          id('LV-', 'Request'), txt('employee', 'Employee', 'people', { width: 190, required: true }), list('type', 'Leave type', ['Annual', 'Sick', 'Unpaid', 'Parental', 'Hajj']),
          dt('start', 'Start date', -20, 60, { required: true }), num('days', 'Days', 1, 21), status(['Submitted', 'Approved', 'Rejected', 'Cancelled'], [3, 6, 1, 0.5]),
        ],
      },
      {
        id: 'positions', name: 'Positions', noun: 'position', group: 'Setup', count: 60, titleKey: 'title',
        columns: [
          id('POS-', 'Position'), txt('title', 'Title', 'jobTitles', { width: 190 }), txt('department', 'Department', 'departments', { width: 150 }),
          txt('site', 'Site', 'sites', { width: 150 }), money('budget', 'Annual budget', 60000, 420000), status(['Filled', 'Vacant', 'Frozen'], [7, 2, 1]),
        ],
      },
      {
        id: 'payroll-runs', name: 'Payroll runs', noun: 'payroll run', group: 'Transactions', count: 10, titleKey: 'name',
        columns: [
          id('PR-', 'Run'), derived(txt('name', 'Period', 'items', { width: 160 })), num('employees', 'Employees', 108, 124),
          money('gross', 'Gross pay', 1800000, 2100000), money('net', 'Net pay', 0, 0, { readonly: true }), status(['Draft', 'Calculated', 'Approved', 'Paid']),
        ],
        derive: (r, _rng, i) => { r['name'] = `${MONTHS[9 - i]} 2026`; r['net'] = r2(Number(r['gross']) * 0.93); r['status'] = i === 0 ? 'Calculated' : 'Paid'; },
      },
    ],
    workspace: {
      name: 'Workforce overview',
      kpis: [
        { label: 'Active employees', page: 'employees', agg: 'count', where: { field: 'status', in: ['Active', 'Probation'] }, fmt: 'number' },
        { label: 'Leave to approve', page: 'leave-requests', agg: 'count', where: { field: 'status', in: ['Submitted'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Vacant positions', page: 'positions', agg: 'count', where: { field: 'status', in: ['Vacant'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Payroll (latest)', page: 'payroll-runs', agg: 'sum', field: 'gross', where: { field: 'status', in: ['Calculated'] }, fmt: 'money' },
      ],
      trend: { page: 'employees', date: 'hired', value: 'id', label: 'Hires' },
      breakdown: { page: 'employees', field: 'department', label: 'Headcount by department' },
      actions: { page: 'leave-requests', field: 'status', in: ['Submitted'], label: 'Leave awaiting approval' },
    },
  },
  {
    id: 'inventory-management', name: 'Inventory management', icon: 'boxes',
    summary: 'On-hand stock, movements, transfers and counting.',
    pages: [
      {
        id: 'on-hand', name: 'On-hand inventory', noun: 'on-hand line', group: 'Inquiries', count: 90, titleKey: 'item',
        columns: [
          pat('id', 'Item number', 'ITM-#####', { type: 'id', width: 120, readonly: true }), txt('item', 'Item', 'items', { width: 200 }),
          txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }), num('onHand', 'On hand', 0, 2400), num('reserved', 'Reserved', 0, 400),
          money('unitCost', 'Unit cost', 2, 1800), money('value', 'Value', 0, 0, { readonly: true }), status(['In stock', 'Low stock', 'Out of stock']),
        ],
        derive: (r, rng) => {
          if (rng() < 0.08) r['onHand'] = 0;
          const oh = Number(r['onHand']); r['reserved'] = Math.min(oh, Number(r['reserved']));
          r['value'] = r2(oh * Number(r['unitCost']));
          r['status'] = oh === 0 ? 'Out of stock' : oh < 120 ? 'Low stock' : 'In stock';
        },
      },
      {
        id: 'movements', name: 'Inventory movements', noun: 'movement', group: 'Transactions', count: 180, titleKey: 'item',
        columns: [
          id('MOV-', 'Movement'), txt('item', 'Item', 'items', { width: 200 }), list('type', 'Type', ['Receipt', 'Issue', 'Transfer', 'Adjustment']),
          txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }), dt('date', 'Date', -45, 0), num('qty', 'Quantity', 1, 600), money('value', 'Value', 20, 90000),
          status(['Posted', 'Pending'], [8, 2]),
        ],
      },
      {
        id: 'transfer-orders', name: 'Transfer orders', noun: 'transfer order', group: 'Transactions', count: 54, titleKey: 'to',
        columns: [
          id('TO-', 'Transfer order'), txt('from', 'From warehouse', 'warehouses', { width: 180 }), txt('to', 'To warehouse', 'warehouses', { width: 180 }),
          dt('ship', 'Ship date', -20, 15), num('lines', 'Lines', 1, 40), status(['Created', 'Shipped', 'Received'], [2, 3, 5]),
        ],
      },
      {
        id: 'counts', name: 'Counting journals', noun: 'counting journal', group: 'Transactions', count: 30, titleKey: 'warehouse',
        columns: [
          id('CNT-', 'Count'), txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }), dt('date', 'Count date', -60, 5), num('lines', 'Lines', 20, 400),
          money('variance', 'Variance value', 0, 18000), status(['Created', 'Counting', 'In review', 'Posted'], [1, 2, 2, 5]),
        ],
      },
    ],
    workspace: {
      name: 'Inventory overview',
      kpis: [
        { label: 'Inventory value', page: 'on-hand', agg: 'sum', field: 'value', fmt: 'money' },
        { label: 'Low stock lines', page: 'on-hand', agg: 'count', where: { field: 'status', in: ['Low stock'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Out of stock', page: 'on-hand', agg: 'count', where: { field: 'status', in: ['Out of stock'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Transfers in transit', page: 'transfer-orders', agg: 'count', where: { field: 'status', in: ['Shipped'] }, fmt: 'number' },
      ],
      trend: { page: 'movements', date: 'date', value: 'value', label: 'Movement value' },
      breakdown: { page: 'on-hand', field: 'warehouse', label: 'Lines by warehouse' },
      actions: { page: 'on-hand', field: 'status', in: ['Out of stock', 'Low stock'], label: 'Replenishment needed' },
    },
  },
  {
    id: 'procurement', name: 'Procurement', icon: 'cart',
    summary: 'Purchase orders, requisitions, quotations, suppliers, agreements, consignment, reports and setup.',
    menus: PROC_MENUS,
    pages: procurementPages([
      {
        id: 'purchase-orders', name: 'Purchase orders', noun: 'purchase order', group: 'Purchase orders', icon: 'cart', count: 160, titleKey: 'vendor',
        columns: [
          id('PO-', 'Purchase order'), txt('vendor', 'Supplier', 'vendors', { width: 220, required: true }), dt('date', 'Order date', -90, 0, { required: true }),
          derived(dt('delivery', 'Delivery date', 0, 0)), money('amount', 'Amount', 900, 280000, { required: true }), txt('buyer', 'Buyer', 'people', { width: 160 }),
          status(PO_STATUSES, [1, 1, 1, 3, 2, 3, 4, 0.5]),
        ],
        newestFirst: true,
        derive: (r, _rng, i) => { r['delivery'] = addDays(String(r['date']), 7 + (String(r['id']).charCodeAt(5) % 30)); if (ME(i)) r['buyer'] = ME(i); },
      },
      {
        id: 'requisitions', name: 'Purchase requisitions', noun: 'requisition', group: 'Purchase requisitions', icon: 'file', count: 88, titleKey: 'description',
        columns: [
          id('PRQ-', 'Requisition'), list('description', 'Description', ['Spare parts for line 2', 'Office furniture', 'Laptops for new hires', 'Safety equipment', 'Packaging materials', 'Lab consumables', 'Forklift tyres'], { width: 210, required: true }),
          txt('requester', 'Requester', 'people', { width: 160 }), txt('department', 'Department', 'departments', { width: 140 }), dt('required', 'Required by', -5, 45),
          money('amount', 'Estimated amount', 300, 95000), txt('approver', 'Approver', 'people', { width: 160 }), status(PR_STATUSES, [1, 3, 2, 0.5, 4]),
        ],
        newestFirst: true,
        derive: (r, _rng, i) => { if (ME(i)) r['requester'] = ME(i); if (ME(i + 3)) r['approver'] = ME(i + 3); },
      },
      {
        id: 'rfqs', name: 'Quotations', noun: 'quotation', group: 'Quotations', icon: 'send', count: 34, titleKey: 'title',
        columns: [
          id('RFQ-', 'Quotation'), list('title', 'Title', ['Annual steel supply', 'Freight services 2027', 'Packaging tender', 'Facility cleaning', 'IT hardware refresh', 'PPE framework'], { width: 210 }),
          txt('category', 'Category', 'categories', { width: 160 }), num('invited', 'Suppliers invited', 2, 12), dt('close', 'Closes', -10, 30),
          status(RFQ_STATUSES, [1, 3, 3, 3, 1]),
        ],
      },
      {
        id: 'agreements', name: 'Purchase agreements', noun: 'agreement', group: 'Purchase agreements', icon: 'briefcase', count: 26, titleKey: 'vendor',
        columns: [
          id('AGR-', 'Agreement'), txt('vendor', 'Supplier', 'vendors', { width: 220 }), dt('from', 'Valid from', -400, -30), dt('to', 'Valid to', -20, 400),
          money('committed', 'Committed amount', 50000, 2400000), pct('utilized', 'Utilized', 5, 99), status(['Active', 'Expiring', 'Expired']),
        ],
        derive: (r) => { const d = -daysBetween(String(r['to']), TODAY); r['status'] = d < 0 ? 'Expired' : d < 45 ? 'Expiring' : 'Active'; },
      },
    ]),
    workspace: {
      name: 'Purchasing',
      kpis: [
        { label: 'Open purchase orders', page: 'purchase-orders', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Confirmed', 'Partially received'] }, fmt: 'money' },
        { label: 'Requisitions to review', page: 'requisitions', agg: 'count', where: { field: 'status', in: ['In review'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Quotations with bids', page: 'rfqs', agg: 'count', where: { field: 'status', in: ['Bids received'] }, fmt: 'number' },
        { label: 'Agreements expiring', page: 'agreements', agg: 'count', where: { field: 'status', in: ['Expiring'] }, fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'purchase-orders', date: 'date', value: 'amount', label: 'Purchase order value' },
      breakdown: { page: 'purchase-orders', field: 'status', label: 'Orders by status' },
      actions: { page: 'requisitions', field: 'status', in: ['In review'], label: 'Requisitions awaiting review' },
    },
  },
  {
    id: 'product-management', name: 'Product management', icon: 'tag',
    summary: 'Products, variants, manufacturing structure, categories, dimensions and product setup.',
    menus: ['Products', 'Manufacturing', 'Reports', 'Categories', 'Setup'],
    pages: [
      /* ---------------- Products ---------------- */
      {
        id: 'products', name: 'Global Products', noun: 'product', group: 'Products', icon: 'boxes', count: 18, titleKey: 'name',
        advancedGrid: true,
        actionPane: PRODUCT_PANE,
        headerFields: ['id', 'name', 'type', 'subtype', 'category', 'status'],
        related: [
          { title: 'Released to companies', page: 'released-products', key: 'name', match: 'name', omit: ['name'] },
          { title: 'Category assignments', page: 'products-by-category', key: 'product', match: 'name', omit: ['product'] },
          { title: 'Bills of materials', page: 'bom-mapping', key: 'product', match: 'name', omit: ['product'] },
          { title: 'Operations', page: 'product-operations', key: 'product', match: 'name', omit: ['product'] },
        ],
        columns: [
          id('P-', 'Product number', { gen: { k: 'seq', prefix: 'P-', start: 10010 } }), cyc('name', 'Product name', [], { width: 220, required: true }),
          list('type', 'Product type', ['Item', 'Service'], { width: 110 }), list('subtype', 'Product subtype', ['Product', 'Product master'], { width: 140 }),
          txt('category', 'Category', 'categories', { width: 160 }), list('storageDim', 'Storage dimension', ['Site-Warehouse', 'Site-Warehouse-Location'], { width: 180 }),
          list('trackingDim', 'Tracking dimension', ['None', 'Batch', 'Serial'], { width: 150 }), status(['Active', 'Draft', 'Discontinued'], [8, 1, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = ITEM_NAMES[i % ITEM_NAMES.length]; r['type'] = 'Item'; r['subtype'] = 'Product'; },
      },
      {
        id: 'matrix-products', name: 'Matrix Products', noun: 'matrix product', group: 'Products', icon: 'grid', count: 10, titleKey: 'name',
        // Not in the Products menu; opened from a product's action pane (Variants > Matrix products).
        inMenu: false,
        advancedGrid: true,
        columns: [
          id('PM-', 'Product master', { gen: { k: 'seq', prefix: 'PM-', start: 2001, pad: 5 } }),
          cyc('name', 'Product name', ['Work polo shirt', 'Safety coverall', 'Hi-vis vest', 'Safety boots', 'Cotton T-shirt', 'Chef jacket', 'Uniform trousers', 'Rain jacket', 'Fleece pullover', 'Industrial gloves'], { width: 200, required: true }),
          cyc('dimensions', 'Product dimension', ['Size-Color', 'Size-Color-Style', 'Size-Color', 'Size', 'Size-Color', 'Size-Color-Style', 'Size-Style', 'Size-Color', 'Size-Color', 'Size'], { width: 170 }),
          cyc('sizeGroup', 'Size group', ['Apparel letters', 'Apparel letters', 'Apparel letters', 'Footwear EU', 'Apparel letters', 'Apparel letters', 'Trousers waist', 'Apparel letters', 'Apparel letters', 'Glove sizes'], { width: 150 }),
          list('colorGroup', 'Color group', ['Core colors', 'Hi-vis colors', 'Corporate colors'], { width: 150 }),
          num('variants', 'Variants', 6, 48), status(['Active', 'Draft', 'Discontinued'], [7, 2, 1]),
        ],
      },
      {
        // List rows mirror the released products kept in the product tables (/api/released-products); one row per product and company.
        id: 'released-products', name: 'Released Products', noun: 'released product', group: 'Products', icon: 'check', count: 0, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Release', type: 'id', gen: { k: 'derived' }, width: 150, readonly: true },
          { key: 'code', label: 'Product number', type: 'text', gen: { k: 'derived' }, width: 130 },
          { key: 'name', label: 'Product name', type: 'text', gen: { k: 'derived' }, width: 220 },
          { key: 'company', label: 'Company', type: 'text', gen: { k: 'derived' }, width: 100 },
          { key: 'category', label: 'Item category', type: 'text', gen: { k: 'derived' }, width: 150 },
          { key: 'type', label: 'Product type', type: 'text', gen: { k: 'derived' }, width: 110 },
          { key: 'unit', label: 'Base UoM', type: 'text', gen: { k: 'derived' }, width: 90 },
          { key: 'price', label: 'Base sales price', type: 'money', gen: { k: 'derived' }, width: 140 },
          { key: 'completeness', label: 'Completeness', type: 'percent', gen: { k: 'derived' }, width: 120 },
          st('status', 'Lifecycle status', ['Draft', 'In Review', 'Active', 'Blocked', 'Phase-Out', 'Obsolete', 'Archived'], [0, 0, 1]),
        ],
      },
      {
        id: 'products-by-category', name: 'Products by category', noun: 'category assignment', group: 'Products', icon: 'tag', count: 36, titleKey: 'product',
        columns: [
          id('PCA-', 'Assignment'), txt('category', 'Category', 'categories', { width: 170 }), txt('product', 'Product', 'items', { width: 210 }),
          list('hierarchy', 'Category hierarchy', ['Retail product hierarchy', 'Procurement category hierarchy', 'Sales reporting hierarchy'], { width: 220 }),
          dt('from', 'Assigned on', -400, 0), status(['Active', 'Inactive'], [9, 1]),
        ],
      },

      /* ---------------- Manufacturing ---------------- */
      {
        id: 'bom-mapping', name: 'BOM mapping', noun: 'BOM mapping', group: 'Manufacturing', icon: 'layers', count: 40, titleKey: 'product',
        columns: [
          id('BOM-', 'BOM'), txt('product', 'Finished good', 'items', { width: 210 }), pat('version', 'Version', 'V#', { width: 90 }),
          list('site', 'Site', ['Dubai', 'Jebel Ali', 'Sharjah', 'Riyadh'], { width: 110 }), num('lines', 'Components', 2, 36),
          dt('from', 'Valid from', -500, 0), status(['Approved', 'Draft', 'Inactive'], [7, 2, 1]),
        ],
      },
      {
        id: 'finished-goods', name: 'Finish Goods', noun: 'finished good', group: 'Manufacturing', icon: 'boxes', count: 24, titleKey: 'name',
        columns: [
          id('FG-', 'Item number', { gen: { k: 'seq', prefix: 'FG-', start: 10010 } }), cyc('name', 'Product name', [], { width: 220, required: true }),
          txt('category', 'Category', 'categories', { width: 160 }), pat('bom', 'Active BOM', 'BOM-0010##', { width: 130 }),
          list('unit', 'Unit', ['pcs', 'box', 'set', 'kg'], { width: 80 }), money('cost', 'Standard cost', 5, 3800),
          status(['Active', 'Draft', 'Discontinued'], [8, 1, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = ITEM_NAMES[i % ITEM_NAMES.length]; },
      },
      {
        id: 'raw-materials', name: 'Raw materials', noun: 'raw material', group: 'Manufacturing', icon: 'database', count: 30, titleKey: 'name',
        columns: [
          id('RM-', 'Item number', { gen: { k: 'seq', prefix: 'RM-', start: 20010 } }),
          cyc('name', 'Material', ['Steel sheet 2mm', 'Aluminium profile', 'Copper wire 1.5mm', 'PVC granules', 'Cotton fabric', 'Polyester thread', 'Cardboard carton', 'Stretch film', 'Epoxy resin', 'Titanium dioxide', 'Industrial adhesive', 'Rubber gasket', 'Hex bolt M8', 'Paint base white', 'Glass panel 6mm'], { width: 200, required: true }),
          list('unit', 'Unit', ['kg', 'm', 'pcs', 'L', 'roll'], { width: 80 }), txt('vendor', 'Main vendor', 'vendors', { width: 190 }),
          num('onHand', 'On hand', 0, 4800), num('reorder', 'Reorder point', 50, 900), money('cost', 'Unit cost', 1, 220),
          status(['Active', 'Blocked', 'Discontinued'], [8, 1, 1]),
        ],
      },
      {
        id: 'operations', name: 'Operations', noun: 'operation', group: 'Manufacturing', icon: 'settings', count: 14, titleKey: 'name',
        columns: [
          id('OPR-', 'Operation', { gen: { k: 'seq', prefix: 'OPR-', start: 10, pad: 4 } }),
          cyc('name', 'Name', ['Cutting', 'Bending', 'Welding', 'Machining', 'Assembly', 'Painting', 'Curing', 'Mixing', 'Filling', 'Sewing', 'Quality inspection', 'Labelling', 'Packing', 'Palletising'], { width: 180, required: true }),
          txt('workCenter', 'Work center', 'workCenters', { width: 170 }), num('setup', 'Setup time (min)', 5, 60), num('run', 'Run time (min)', 1, 45),
          status(['Active', 'Inactive'], [9, 1]),
        ],
      },
      {
        id: 'product-operations', name: 'Product vs Operations', noun: 'product operation', group: 'Manufacturing', icon: 'mapping', count: 60, titleKey: 'product',
        columns: [
          id('PO-', 'Route line'), txt('product', 'Product', 'items', { width: 210 }), num('seq', 'Sequence', 10, 90, { width: 100 }),
          list('operation', 'Operation', ['Cutting', 'Welding', 'Machining', 'Assembly', 'Painting', 'Quality inspection', 'Packing'], { width: 160 }),
          txt('workCenter', 'Work center', 'workCenters', { width: 170 }), num('run', 'Run time (min)', 1, 45), status(['Approved', 'Draft'], [8, 2]),
        ],
      },

      /* ---------------- Reports ---------------- */
      {
        id: 'products-report', name: 'Products report', noun: 'product', group: 'Reports', icon: 'inquiry', count: 40, titleKey: 'name',
        columns: [
          id('ITM-', 'Item number', { gen: { k: 'seq', prefix: 'ITM-', start: 10010 } }), cyc('name', 'Product name', [], { width: 220 }),
          txt('category', 'Category', 'categories', { width: 160 }), list('type', 'Product type', ['Item', 'Service'], { width: 110 }),
          list('lifecycle', 'Lifecycle state', ['Active', 'Phase-out', 'Prototype'], { width: 140 }), num('onHand', 'On hand', 0, 2400),
          money('price', 'Base price', 2, 4200), status(['Active', 'Draft', 'Discontinued'], [8, 1, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = ITEM_NAMES[i % ITEM_NAMES.length]; },
      },

      /* ---------------- Categories ---------------- */
      {
        id: 'categories', name: 'Category', noun: 'category', group: 'Categories', icon: 'tag', count: 7, titleKey: 'name',
        columns: [
          id('CAT-', 'Category'), cyc('name', 'Name', [], { width: 200 }), num('products', 'Products', 12, 340), txt('owner', 'Category manager', 'people', { width: 170 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
        derive: (r, _rng, i) => { r['name'] = CATEGORIES[i % CATEGORIES.length]; },
      },
      {
        id: 'category-hierarchies', name: 'Category hierarchies', noun: 'category hierarchy', group: 'Categories', icon: 'hierarchy', count: 4, titleKey: 'name',
        columns: [
          id('CH-', 'Hierarchy', { gen: { k: 'seq', prefix: 'CH-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Retail product hierarchy', 'Procurement category hierarchy', 'Commodity code hierarchy', 'Sales reporting hierarchy'], { width: 240, required: true }),
          cyc('role', 'Used for', ['Retail assortments', 'Procurement', 'Customs and trade', 'Sales reporting'], { width: 170 }),
          num('levels', 'Levels', 2, 5), num('categories', 'Categories', 7, 60), status(['Active', 'Inactive'], [1, 0]),
        ],
      },

      /* ---------------- Setup ---------------- */
      {
        id: 'pim-parameters', name: 'Product management configuration', noun: 'configuration setting', group: 'Setup', icon: 'sliders', count: 8, titleKey: 'name',
        columns: [
          id('PIM-', 'Parameter', { gen: { k: 'seq', prefix: 'PIM-', start: 1, pad: 3 } }),
          cyc('name', 'Parameter', ['Product number sequence', 'Default product type', 'Default storage dimension', 'Default tracking dimension', 'Use product lifecycle states', 'Default lifecycle state on release', 'Variant naming format', 'Require category on new products'], { width: 260, required: true }),
          cyc('value', 'Value', ['P-######', 'Item', 'Site-Warehouse', 'None', 'Yes', 'Active', 'Name - Size - Color', 'Yes'], { width: 200 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'authorization-process', name: 'Authorization process', noun: 'approval step', group: 'Setup', icon: 'shield', count: 8, titleKey: 'name',
        columns: [
          id('AUTH-', 'Step', { gen: { k: 'seq', prefix: 'AUTH-', start: 1, pad: 3 } }),
          cyc('name', 'Process', ['New product approval', 'New product approval', 'Product release', 'Product release', 'Price change', 'BOM approval', 'Lifecycle change', 'Product deactivation'], { width: 200, required: true }),
          cyc('step', 'Step', ['1', '2', '1', '2', '1', '1', '1', '1'], { width: 70 }),
          cyc('approver', 'Approver', ['Product manager', 'Finance controller', 'Product manager', 'Supply chain manager', 'Commercial manager', 'Production manager', 'Product manager', 'Finance controller'], { width: 180 }),
          cyc('rule', 'Applies when', ['Always', 'Cost over AED 5,000', 'Always', 'Stocked products', 'Change over 10%', 'Always', 'Moving to Phase-out', 'Always'], { width: 170 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'relationship-types', name: 'Product relationship types', noun: 'relationship type', group: 'Setup', icon: 'endpoint', count: 6, titleKey: 'name',
        columns: [
          id('REL-', 'Type', { gen: { k: 'seq', prefix: 'REL-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Accessory', 'Bundle', 'Cross-sell', 'Up-sell', 'Substitute', 'Spare part'], { width: 160, required: true }),
          cyc('description', 'Description', ['Sold alongside the main product', 'Sold together as one product', 'Suggested with the product', 'Higher-value alternative', 'Can replace the product', 'Used to service the product'], { width: 260 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'lifecycle-states', name: 'Product lifecycle state', noun: 'lifecycle state', group: 'Setup', icon: 'refresh', count: 6, titleKey: 'name',
        columns: [
          id('PLS-', 'State', { gen: { k: 'seq', prefix: 'PLS-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Design', 'Prototype', 'Active', 'Phase-out', 'Discontinued', 'Obsolete'], { width: 160, required: true }),
          cyc('planning', 'Active for planning', ['No', 'No', 'Yes', 'Yes', 'No', 'No'], { width: 150 }),
          cyc('sales', 'Can be sold', ['No', 'No', 'Yes', 'Yes', 'No', 'No'], { width: 120 }), status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      /* ---------------- Setup > Dimension ---------------- */
      {
        id: 'product-dimensions', name: 'Product dimension', noun: 'product dimension group', group: 'Setup', subgroup: 'Dimension', icon: 'grid', count: 6, titleKey: 'name',
        columns: [
          id('PDG-', 'Dimension group', { gen: { k: 'seq', prefix: 'PDG-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Size-Color', 'Size-Color-Style', 'Size', 'Color', 'Size-Style', 'Configuration'], { width: 180, required: true }),
          cyc('active', 'Active dimensions', ['Size, Color', 'Size, Color, Style', 'Size', 'Color', 'Size, Style', 'Configuration'], { width: 180 }),
          num('products', 'Products', 2, 40), status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'storage-dimensions', name: 'Storage dimension', noun: 'storage dimension group', group: 'Setup', subgroup: 'Dimension', icon: 'warehouse', count: 4, titleKey: 'name',
        columns: [
          id('SDG-', 'Dimension group', { gen: { k: 'seq', prefix: 'SDG-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Site-Warehouse', 'Site-Warehouse-Location', 'Site-Warehouse-Location-Pallet', 'Site only'], { width: 240, required: true }),
          cyc('warehouseMandatory', 'Warehouse mandatory', ['Yes', 'Yes', 'Yes', 'No'], { width: 160 }),
          cyc('locationActive', 'Location tracked', ['No', 'Yes', 'Yes', 'No'], { width: 140 }),
          num('products', 'Products', 3, 120), status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'tracking-dimensions', name: 'Tracking dimension', noun: 'tracking dimension group', group: 'Setup', subgroup: 'Dimension', icon: 'badge', count: 4, titleKey: 'name',
        columns: [
          id('TDG-', 'Dimension group', { gen: { k: 'seq', prefix: 'TDG-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['None', 'Batch', 'Serial', 'Batch-Serial'], { width: 180, required: true }),
          cyc('batch', 'Batch number', ['No', 'Yes', 'No', 'Yes'], { width: 130 }), cyc('serial', 'Serial number', ['No', 'No', 'Yes', 'Yes'], { width: 130 }),
          num('products', 'Products', 3, 120), status(['Active', 'Inactive'], [1, 0]),
        ],
      },

      /* ---------------- Setup > Matrix type ---------------- */
      {
        id: 'colors', name: 'Colors', noun: 'color', group: 'Setup', subgroup: 'Matrix type', icon: 'palette', count: 10, titleKey: 'name',
        columns: [
          id('CLR-', 'Color', { gen: { k: 'seq', prefix: 'CLR-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Black', 'White', 'Navy', 'Red', 'Hi-vis yellow', 'Hi-vis orange', 'Grey', 'Green', 'Royal blue', 'Khaki'], { width: 160, required: true }),
          cyc('hex', 'Color code', ['#1B1B1B', '#FFFFFF', '#1F2A44', '#C62828', '#E6F21C', '#FF7A00', '#8A8F98', '#2E7D32', '#2856C8', '#B9A57A'], { width: 120 }),
          cyc('group', 'Color group', ['Core colors', 'Core colors', 'Corporate colors', 'Core colors', 'Hi-vis colors', 'Hi-vis colors', 'Core colors', 'Corporate colors', 'Corporate colors', 'Core colors'], { width: 150 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'sizes', name: 'Sizes', noun: 'size', group: 'Setup', subgroup: 'Matrix type', icon: 'ruler', count: 12, titleKey: 'name',
        columns: [
          id('SZ-', 'Size', { gen: { k: 'seq', prefix: 'SZ-', start: 1, pad: 3 } }),
          cyc('name', 'Size', ['XS', 'S', 'M', 'L', 'XL', 'XXL', '38', '40', '42', '44', '46', '48'], { width: 100, required: true }),
          cyc('description', 'Description', ['Extra small', 'Small', 'Medium', 'Large', 'Extra large', 'Double extra large', 'EU 38', 'EU 40', 'EU 42', 'EU 44', 'EU 46', 'EU 48'], { width: 180 }),
          cyc('group', 'Size group', ['Apparel letters', 'Apparel letters', 'Apparel letters', 'Apparel letters', 'Apparel letters', 'Apparel letters', 'Footwear EU', 'Footwear EU', 'Footwear EU', 'Footwear EU', 'Footwear EU', 'Footwear EU'], { width: 150 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'matrix-types', name: 'Type', noun: 'type', group: 'Setup', subgroup: 'Matrix type', icon: 'designer', count: 6, titleKey: 'name',
        columns: [
          id('TYP-', 'Type', { gen: { k: 'seq', prefix: 'TYP-', start: 1, pad: 3 } }),
          cyc('name', 'Name', ['Short sleeve', 'Long sleeve', 'Slim fit', 'Regular fit', 'Reflective', 'Insulated'], { width: 160, required: true }),
          cyc('description', 'Description', ['Shirt with short sleeves', 'Shirt with long sleeves', 'Close-fitting cut', 'Standard cut', 'With reflective strips', 'Lined for cold conditions'], { width: 220 }),
          cyc('group', 'Type group', ['Shirt styles', 'Shirt styles', 'Trouser fits', 'Trouser fits', 'Outerwear styles', 'Outerwear styles'], { width: 160 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },

      /* ---------------- Setup > Unit of measurement ---------------- */
      {
        id: 'units', name: 'Unit', noun: 'unit', group: 'Setup', subgroup: 'Unit of measurement', icon: 'ruler', count: 12, titleKey: 'name',
        columns: [
          id('UOM-', 'Unit', { gen: { k: 'seq', prefix: 'UOM-', start: 1, pad: 3 } }),
          cyc('symbol', 'Symbol', ['ea', 'pcs', 'box', 'ctn', 'kg', 'g', 'm', 'cm', 'l', 'ml', 'pr', 'set'], { width: 90, required: true }),
          cyc('name', 'Name', ['Each', 'Pieces', 'Box', 'Carton', 'Kilogram', 'Gram', 'Meter', 'Centimeter', 'Liter', 'Milliliter', 'Pair', 'Set'], { width: 150, required: true }),
          cyc('unitClass', 'Unit class', ['Quantity', 'Quantity', 'Quantity', 'Quantity', 'Mass', 'Mass', 'Length', 'Length', 'Volume', 'Volume', 'Quantity', 'Quantity'], { width: 130 }),
          cyc('decimals', 'Decimals', ['0', '0', '0', '0', '3', '0', '2', '0', '3', '0', '0', '0'], { width: 90 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
      {
        id: 'unit-mapping', name: 'Unit Mapping', noun: 'unit mapping', group: 'Setup', subgroup: 'Unit of measurement', icon: 'mapping', count: 10, titleKey: 'from',
        columns: [
          id('UMAP-', 'Mapping', { gen: { k: 'seq', prefix: 'UMAP-', start: 1, pad: 3 } }),
          cyc('from', 'From unit', ['box', 'ctn', 'ctn', 'kg', 'm', 'l', 'pr', 'set', 'box', 'pcs'], { width: 110, required: true }),
          cyc('factor', 'Factor', ['12', '24', '4', '1000', '100', '1000', '2', '6', '10', '1'], { width: 90, required: true }),
          cyc('to', 'To unit', ['pcs', 'pcs', 'box', 'g', 'cm', 'ml', 'pcs', 'pcs', 'ea', 'ea'], { width: 110, required: true }),
          cyc('scope', 'Applies to', ['All products', 'All products', 'Safety gloves', 'All products', 'All products', 'All products', 'Safety boots', 'Tool kits', 'Fasteners', 'All products'], { width: 160 }),
          status(['Active', 'Inactive'], [1, 0]),
        ],
      },
    ],
    workspace: {
      name: 'Product information',
      kpis: [
        { label: 'Active products', page: 'released-products', agg: 'count', where: { field: 'status', in: ['Active'] }, fmt: 'number' },
        { label: 'Products in draft', page: 'released-products', agg: 'count', where: { field: 'status', in: ['Draft'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Approved BOMs', page: 'bom-mapping', agg: 'count', where: { field: 'status', in: ['Approved'] }, fmt: 'number' },
        { label: 'Product variants', page: 'matrix-products', agg: 'sum', field: 'variants', fmt: 'number' },
      ],
      trend: { page: 'bom-mapping', date: 'from', value: 'lines', label: 'BOM components' },
      breakdown: { page: 'bom-mapping', field: 'status', label: 'BOMs by status' },
      actions: { page: 'bom-mapping', field: 'status', in: ['Draft'], label: 'BOMs awaiting approval' },
    },
  },
  {
    id: 'production-control', name: 'Production control', icon: 'factory',
    summary: 'Production orders, work centers and routes.',
    pages: [
      {
        id: 'production-orders', name: 'Production orders', noun: 'production order', group: 'Transactions', count: 130, titleKey: 'product',
        columns: [
          id('PRD-', 'Production order'), txt('product', 'Product', 'items', { width: 200, required: true }), num('qty', 'Quantity', 10, 5000, { required: true }),
          dt('start', 'Start date', -25, 20, { required: true }), derived(dt('end', 'End date', 0, 0)), txt('workCenter', 'Work center', 'workCenters', { width: 160 }),
          status(['Created', 'Scheduled', 'Released', 'Started', 'Reported finished', 'Ended'], [1, 2, 2, 3, 2, 4]),
        ],
        derive: due('start', 'end', (r) => 2 + (Number(r['qty']) % 9)),
      },
      {
        id: 'work-centers', name: 'Work centers', noun: 'work center', group: 'Setup', count: 7, titleKey: 'name',
        columns: [
          id('WC-', 'Work center'), cyc('name', 'Name', [], { width: 180 }), txt('site', 'Site', 'sites', { width: 150 }), num('capacity', 'Capacity (h/day)', 8, 24, { width: 130 }),
          pct('utilization', 'Utilization', 42, 98), status(['Running', 'Idle', 'Down'], [7, 2, 1]),
        ],
        derive: (r, _rng, i) => { r['name'] = WORK_CENTERS[i % WORK_CENTERS.length]; },
      },
      {
        id: 'routes', name: 'Routes', noun: 'route', group: 'Masters', count: 32, titleKey: 'product',
        columns: [
          id('RTE-', 'Route'), txt('product', 'Product', 'items', { width: 200 }), num('operations', 'Operations', 2, 14), pct('runTime', 'Run time (h)', 0.5, 18, { type: 'number' }),
          status(['Approved', 'Draft'], [8, 2]),
        ],
      },
    ],
    workspace: {
      name: 'Production floor',
      kpis: [
        { label: 'Orders in progress', page: 'production-orders', agg: 'count', where: { field: 'status', in: ['Released', 'Started'] }, fmt: 'number' },
        { label: 'Units planned', page: 'production-orders', agg: 'sum', field: 'qty', where: { field: 'status', in: ['Created', 'Scheduled', 'Released', 'Started'] }, fmt: 'number' },
        { label: 'Average utilization', page: 'work-centers', agg: 'avg', field: 'utilization', fmt: 'percent' },
        { label: 'Work centers down', page: 'work-centers', agg: 'count', where: { field: 'status', in: ['Down'] }, fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'production-orders', date: 'start', value: 'qty', label: 'Units started' },
      breakdown: { page: 'production-orders', field: 'status', label: 'Orders by status' },
      actions: { page: 'production-orders', field: 'status', in: ['Reported finished'], label: 'Orders ready to end' },
    },
  },
  {
    id: 'project-and-accounting', name: 'Project and accounting', icon: 'briefcase',
    summary: 'Projects, timesheets, expenses and project billing.',
    pages: [
      {
        id: 'projects', name: 'Projects', noun: 'project', group: 'Masters', count: 10, titleKey: 'name',
        columns: [
          id('PRJ-', 'Project'), cyc('name', 'Name', [], { width: 230, required: true }), txt('customer', 'Customer', 'customers', { width: 200 }),
          txt('manager', 'Project manager', 'people', { width: 170 }), dt('start', 'Start date', -300, -20), dt('end', 'End date', 20, 300),
          money('budget', 'Budget', 120000, 4500000), money('actual', 'Actual cost', 0, 0, { readonly: true }), pct('complete', 'Complete', 5, 96),
          status(['Planned', 'In progress', 'On hold', 'Completed'], [1, 6, 1, 2]),
        ],
        derive: (r, rng, i) => {
          r['name'] = PROJECT_NAMES[i % PROJECT_NAMES.length];
          r['actual'] = r2(Number(r['budget']) * (Number(r['complete']) / 100) * (0.85 + rng() * 0.35));
        },
      },
      {
        id: 'timesheets', name: 'Timesheets', noun: 'timesheet', group: 'Transactions', count: 140, titleKey: 'employee',
        columns: [
          id('TS-', 'Timesheet'), txt('employee', 'Employee', 'people', { width: 180 }), txt('project', 'Project', 'projects', { width: 210 }),
          dt('week', 'Week starting', -56, 0), num('hours', 'Hours', 8, 52), status(['Draft', 'Submitted', 'Approved', 'Returned'], [1, 3, 6, 0.5]),
        ],
      },
      {
        id: 'expenses', name: 'Expense reports', noun: 'expense report', group: 'Transactions', count: 80, titleKey: 'employee',
        columns: [
          id('EXP-', 'Expense report'), txt('employee', 'Employee', 'people', { width: 180 }), txt('project', 'Project', 'projects', { width: 210 }),
          list('category', 'Category', ['Travel', 'Meals', 'Materials', 'Subcontract', 'Accommodation']), dt('date', 'Date', -60, 0), money('amount', 'Amount', 40, 18000),
          status(['Draft', 'Submitted', 'Approved', 'Paid', 'Rejected'], [1, 3, 3, 4, 0.5]),
        ],
      },
      {
        id: 'project-invoices', name: 'Project invoices', noun: 'project invoice', group: 'Transactions', count: 46, titleKey: 'project',
        columns: [
          id('PINV-', 'Invoice'), txt('project', 'Project', 'projects', { width: 210 }), txt('customer', 'Customer', 'customers', { width: 200 }),
          dt('date', 'Invoice date', -120, 0), money('amount', 'Amount', 12000, 680000), status(['Proposal', 'Invoiced', 'Paid'], [2, 3, 5]),
        ],
      },
    ],
    workspace: {
      name: 'Project management',
      kpis: [
        { label: 'Projects in progress', page: 'projects', agg: 'count', where: { field: 'status', in: ['In progress'] }, fmt: 'number' },
        { label: 'Total budget', page: 'projects', agg: 'sum', field: 'budget', fmt: 'money' },
        { label: 'Timesheets to approve', page: 'timesheets', agg: 'count', where: { field: 'status', in: ['Submitted'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Unbilled proposals', page: 'project-invoices', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Proposal'] }, fmt: 'money', goodWhen: 'down' },
      ],
      trend: { page: 'project-invoices', date: 'date', value: 'amount', label: 'Project billing' },
      breakdown: { page: 'timesheets', field: 'status', label: 'Timesheets by status' },
      actions: { page: 'timesheets', field: 'status', in: ['Submitted'], label: 'Timesheets awaiting approval' },
    },
  },
  {
    id: 'quality-control', name: 'Quality control', icon: 'badge',
    summary: 'Quality orders, non-conformances and test groups.',
    pages: [
      {
        id: 'quality-orders', name: 'Quality orders', noun: 'quality order', group: 'Transactions', count: 120, titleKey: 'item',
        columns: [
          id('QO-', 'Quality order'), txt('item', 'Item', 'items', { width: 200 }), pat('reference', 'Source', 'PRD-######'),
          list('testGroup', 'Test group', ['Dimensional', 'Visual', 'Chemical', 'Electrical', 'Packaging']), num('sample', 'Sample size', 3, 125),
          dt('date', 'Created', -45, 0), status(['Open', 'Passed', 'Failed'], [3, 7, 1]),
        ],
      },
      {
        id: 'nonconformances', name: 'Non-conformances', noun: 'non-conformance', group: 'Transactions', count: 48, titleKey: 'item',
        columns: [
          id('NC-', 'Non-conformance'), txt('item', 'Item', 'items', { width: 200 }), list('type', 'Type', ['Customer complaint', 'Vendor defect', 'Internal'], { width: 170 }),
          st('severity', 'Severity', ['Minor', 'Major', 'Critical'], [5, 3, 1]), dt('date', 'Reported', -80, 0), txt('owner', 'Owner', 'people', { width: 160 }),
          money('cost', 'Cost of quality', 0, 45000), status(['New', 'Investigating', 'Corrective action', 'Closed'], [1, 2, 2, 4]),
        ],
      },
      {
        id: 'test-groups', name: 'Test groups', noun: 'test group', group: 'Setup', count: 12, titleKey: 'name',
        columns: [
          id('TG-', 'Test group'), list('name', 'Name', ['Dimensional check', 'Visual inspection', 'Tensile test', 'Insulation resistance', 'Drop test', 'Moisture content'], { width: 200 }),
          num('tests', 'Tests', 2, 18), pct('aql', 'Acceptable quality level', 0.4, 4), status(['Active', 'Inactive'], [9, 1]),
        ],
      },
    ],
    workspace: {
      name: 'Quality management',
      kpis: [
        { label: 'Open quality orders', page: 'quality-orders', agg: 'count', where: { field: 'status', in: ['Open'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Failed inspections', page: 'quality-orders', agg: 'count', where: { field: 'status', in: ['Failed'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Open non-conformances', page: 'nonconformances', agg: 'count', where: { field: 'status', in: ['New', 'Investigating', 'Corrective action'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Cost of quality', page: 'nonconformances', agg: 'sum', field: 'cost', fmt: 'money', goodWhen: 'down' },
      ],
      trend: { page: 'nonconformances', date: 'date', value: 'cost', label: 'Cost of quality' },
      breakdown: { page: 'quality-orders', field: 'status', label: 'Quality orders by result' },
      actions: { page: 'nonconformances', field: 'severity', in: ['Critical', 'Major'], label: 'Major and critical issues' },
    },
  },
  {
    id: 'retail-and-commerce', name: 'Retail and Commerce', icon: 'store',
    summary: 'Stores, transactions, promotions and online orders.',
    pages: [
      {
        id: 'stores', name: 'Stores', noun: 'store', group: 'Masters', count: 7, titleKey: 'name',
        columns: [
          id('ST-', 'Store'), cyc('name', 'Name', [], { width: 200 }), list('channel', 'Channel', ['Store', 'Outlet', 'Kiosk', 'Online']),
          txt('manager', 'Manager', 'people', { width: 160 }), num('registers', 'Registers', 1, 14), money('mtd', 'Sales MTD', 40000, 2200000),
          status(['Open', 'Renovation', 'Closed'], [8, 1, 0.3]),
        ],
        derive: (r, _rng, i) => { r['name'] = STORES[i % STORES.length]; if (r['name'] === 'Online store') r['channel'] = 'Online'; },
      },
      {
        id: 'retail-transactions', name: 'Retail transactions', noun: 'transaction', group: 'Transactions', count: 200, titleKey: 'store',
        columns: [
          id('RT-', 'Transaction'), txt('store', 'Store', 'stores', { width: 190 }), dt('date', 'Date', -30, 0), pat('register', 'Register', 'REG-##', { width: 100 }),
          num('items', 'Items', 1, 24), money('total', 'Total', 8, 3800), list('payment', 'Payment', ['Cash', 'Card', 'Wallet']),
          status(['Completed', 'Returned', 'Voided'], [12, 1, 0.5]),
        ],
      },
      {
        id: 'online-orders', name: 'Online orders', noun: 'online order', group: 'Transactions', count: 120, titleKey: 'customer',
        columns: [
          id('WEB-', 'Order'), txt('customer', 'Customer', 'people', { width: 180 }), dt('date', 'Order date', -21, 0), money('amount', 'Amount', 25, 2600),
          list('fulfilment', 'Fulfilment', ['Ship to home', 'Click and collect']), status(['New', 'Picking', 'Shipped', 'Delivered', 'Returned'], [2, 2, 2, 6, 0.5]),
        ],
      },
      {
        id: 'promotions', name: 'Promotions', noun: 'promotion', group: 'Setup', count: 16, titleKey: 'name',
        columns: [
          id('PRM-', 'Promotion'), list('name', 'Name', ['Back to school', 'National Day sale', 'Weekend bundle', 'Loyalty double points', 'Clearance', 'Winter essentials'], { width: 200 }),
          pct('discount', 'Discount', 5, 40), dt('start', 'Start date', -40, 30), dt('end', 'End date', 0, 60), status(['Scheduled', 'Active', 'Expired'], [2, 3, 2]),
        ],
      },
    ],
    workspace: {
      name: 'Store operations',
      kpis: [
        { label: 'Sales month to date', page: 'stores', agg: 'sum', field: 'mtd', fmt: 'money' },
        { label: 'Transactions (30 days)', page: 'retail-transactions', agg: 'count', fmt: 'number' },
        { label: 'Online orders to pick', page: 'online-orders', agg: 'count', where: { field: 'status', in: ['New', 'Picking'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Active promotions', page: 'promotions', agg: 'count', where: { field: 'status', in: ['Active'] }, fmt: 'number' },
      ],
      trend: { page: 'retail-transactions', date: 'date', value: 'total', label: 'Retail sales' },
      breakdown: { page: 'online-orders', field: 'status', label: 'Online orders by status' },
      actions: { page: 'online-orders', field: 'status', in: ['New'], label: 'New online orders' },
    },
  },
  {
    id: 'sales-and-distribution', name: 'Sales & Distribution', icon: 'trend',
    summary: 'Quotations, sales orders, deliveries and returns.',
    pages: [
      {
        id: 'sales-orders', name: 'Sales orders', noun: 'sales order', group: 'Transactions', count: 190, titleKey: 'customer',
        columns: [
          id('SO-', 'Sales order'), txt('customer', 'Customer', 'customers', { width: 220, required: true }), dt('date', 'Order date', -100, 0, { required: true }),
          derived(dt('ship', 'Requested ship', 0, 0)), money('amount', 'Amount', 1200, 320000, { required: true }), txt('rep', 'Sales rep', 'people', { width: 160 }),
          txt('warehouse', 'Warehouse', 'warehouses', { width: 180, section: 'Delivery', hidden: true }),
          status(['Open order', 'Confirmed', 'Picked', 'Delivered', 'Invoiced', 'Cancelled'], [2, 3, 2, 2, 5, 0.4]),
        ],
        derive: due('date', 'ship', (r) => 3 + (Number(String(r['id']).slice(-2)) % 14)),
      },
      {
        id: 'quotations', name: 'Sales quotations', noun: 'quotation', group: 'Transactions', count: 96, titleKey: 'customer',
        columns: [
          id('QT-', 'Quotation'), txt('customer', 'Customer', 'customers', { width: 220 }), dt('date', 'Quote date', -60, 0), derived(dt('expiry', 'Expires', 0, 0)),
          money('amount', 'Amount', 2000, 450000), pct('probability', 'Win probability', 10, 90), txt('rep', 'Sales rep', 'people', { width: 160 }),
          status(['Draft', 'Sent', 'Won', 'Lost'], [1, 4, 3, 2]),
        ],
        derive: due('date', 'expiry', 30),
      },
      {
        id: 'deliveries', name: 'Deliveries', noun: 'delivery', group: 'Transactions', count: 140, titleKey: 'customer',
        columns: [
          id('DLV-', 'Delivery'), pat('order', 'Sales order', 'SO-######'), txt('customer', 'Customer', 'customers', { width: 220 }), dt('date', 'Ship date', -30, 10),
          txt('carrier', 'Carrier', 'carriers', { width: 180 }), txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }),
          status(['Planned', 'Loaded', 'Shipped', 'Delivered'], [2, 1, 3, 6]),
        ],
      },
      {
        id: 'returns', name: 'Return orders', noun: 'return order', group: 'Transactions', count: 34, titleKey: 'customer',
        columns: [
          id('RMA-', 'Return order'), txt('customer', 'Customer', 'customers', { width: 220 }), dt('date', 'Return date', -60, 0),
          list('reason', 'Reason', ['Damaged in transit', 'Wrong item', 'Quality issue', 'Over-delivery'], { width: 170 }), money('amount', 'Amount', 120, 42000),
          status(['Requested', 'Received', 'Credited'], [2, 2, 5]),
        ],
      },
    ],
    workspace: {
      name: 'Order management',
      kpis: [
        { label: 'Open order value', page: 'sales-orders', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Open order', 'Confirmed', 'Picked'] }, fmt: 'money' },
        { label: 'Orders to confirm', page: 'sales-orders', agg: 'count', where: { field: 'status', in: ['Open order'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Quotation pipeline', page: 'quotations', agg: 'sum', field: 'amount', where: { field: 'status', in: ['Draft', 'Sent'] }, fmt: 'money' },
        { label: 'Deliveries in transit', page: 'deliveries', agg: 'count', where: { field: 'status', in: ['Shipped'] }, fmt: 'number' },
      ],
      trend: { page: 'sales-orders', date: 'date', value: 'amount', label: 'Order intake' },
      breakdown: { page: 'sales-orders', field: 'status', label: 'Orders by status' },
      actions: { page: 'sales-orders', field: 'status', in: ['Open order'], label: 'Orders awaiting confirmation' },
    },
  },
  {
    id: 'supplier-portal', name: 'Supplier Portal', icon: 'portal',
    summary: 'Supplier onboarding, bids, invoice submissions and compliance documents.',
    pages: [
      {
        id: 'registrations', name: 'Supplier registrations', noun: 'registration', group: 'Transactions', count: 30, titleKey: 'company',
        columns: [
          id('REG-', 'Registration'), txt('company', 'Company', 'vendors', { width: 220 }), txt('country', 'City', 'cities', { width: 130 }),
          txt('category', 'Category', 'categories', { width: 160 }), dt('date', 'Submitted', -45, 0), status(['Submitted', 'Under review', 'Approved', 'Rejected'], [2, 2, 5, 1]),
        ],
      },
      {
        id: 'bids', name: 'Supplier bids', noun: 'bid', group: 'Transactions', count: 64, titleKey: 'supplier',
        columns: [
          id('BID-', 'Bid'), pat('rfq', 'RFQ', 'RFQ-######'), txt('supplier', 'Supplier', 'vendors', { width: 220 }), money('amount', 'Bid amount', 4000, 900000),
          num('leadTime', 'Lead time (days)', 3, 90, { width: 130 }), dt('date', 'Submitted', -30, 0), status(['Submitted', 'Shortlisted', 'Awarded', 'Declined'], [3, 2, 2, 2]),
        ],
      },
      {
        id: 'submitted-invoices', name: 'Submitted invoices', noun: 'submitted invoice', group: 'Transactions', count: 110, titleKey: 'supplier',
        columns: [
          id('SINV-', 'Submission'), txt('supplier', 'Supplier', 'vendors', { width: 220 }), dt('date', 'Invoice date', -40, 0), money('amount', 'Amount', 500, 160000),
          pat('po', 'Purchase order', 'PO-######'), status(['Submitted', 'Matched', 'Exception', 'Approved'], [2, 3, 1, 5]),
        ],
      },
      {
        id: 'compliance-documents', name: 'Compliance documents', noun: 'document', group: 'Masters', count: 54, titleKey: 'supplier',
        columns: [
          id('DOC-', 'Document'), txt('supplier', 'Supplier', 'vendors', { width: 220 }), list('type', 'Document type', ['Trade license', 'VAT certificate', 'ISO 9001', 'Insurance certificate', 'Bank letter'], { width: 180 }),
          dt('expiry', 'Expiry date', -30, 420), status(['Valid', 'Expiring', 'Expired']),
        ],
        derive: (r) => { const d = -daysBetween(String(r['expiry']), TODAY); r['status'] = d < 0 ? 'Expired' : d < 45 ? 'Expiring' : 'Valid'; },
      },
    ],
    workspace: {
      name: 'Supplier collaboration',
      kpis: [
        { label: 'Registrations to review', page: 'registrations', agg: 'count', where: { field: 'status', in: ['Submitted', 'Under review'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Invoice exceptions', page: 'submitted-invoices', agg: 'count', where: { field: 'status', in: ['Exception'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Bids shortlisted', page: 'bids', agg: 'count', where: { field: 'status', in: ['Shortlisted'] }, fmt: 'number' },
        { label: 'Documents expiring', page: 'compliance-documents', agg: 'count', where: { field: 'status', in: ['Expiring', 'Expired'] }, fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'submitted-invoices', date: 'date', value: 'amount', label: 'Invoices submitted' },
      breakdown: { page: 'submitted-invoices', field: 'status', label: 'Submissions by status' },
      actions: { page: 'submitted-invoices', field: 'status', in: ['Exception'], label: 'Invoice match exceptions' },
    },
  },
  {
    id: 'system-administration', name: 'System administration', icon: 'settings',
    summary: 'Company structure, data, devices, email, integration, reports, security, tax and system setup.',
    menus: ['Company Structures', 'Data management', 'Device setup', 'Email setup', 'Integration', 'Report setup', 'Security and Control', 'Tax Setup', 'System configuration'],
    pages: [
      /* ---------------- Company Structures ---------------- */
      {
        id: 'companies', name: 'Company', noun: 'company', group: 'Company Structures', icon: 'company', count: 6, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Company', type: 'id', gen: { k: 'derived' }, width: 100, readonly: true },
          derived(txt('name', 'Name', 'items', { width: 240 })), derived(txt('country', 'Country / region', 'items', { width: 160 })),
          derived(list('currency', 'Accounting currency', ['AED', 'SAR', 'OMR', 'QAR', 'BHD'], { width: 150 })),
          pat('trn', 'Tax registration number', '100###########3', { width: 190, section: 'Tax' }), derived(txt('city', 'City', 'cities', { width: 130, section: 'Address' })),
          status(['Active', 'Inactive'], [9, 1]),
        ],
        derive: (r, _rng, i) => { const e = LEGAL_ENTITIES[i]; r['id'] = e[0]; r['name'] = e[1]; r['country'] = e[2]; r['currency'] = e[3]; r['city'] = e[4]; },
      },
      {
        id: 'company-hierarchies', name: 'Company hierarchies', noun: 'hierarchy', group: 'Company Structures', icon: 'hierarchy', count: 6, titleKey: 'name',
        columns: [
          id('HIER-', 'Hierarchy'), cyc('name', 'Name', ['Group legal structure', 'Financial consolidation', 'Management reporting', 'Procurement approvals', 'Security access', 'Retail operations'], { width: 220 }),
          cyc('purpose', 'Purpose', ['Legal entities', 'Consolidation', 'Reporting', 'Procurement', 'Security', 'Retail'], { width: 150 }),
          num('levels', 'Levels', 2, 6), num('units', 'Units', 6, 48), dt('effective', 'Effective from', -400, -10), status(['Published', 'Draft'], [8, 2]),
        ],
      },
      {
        id: 'departments', name: 'Departments', noun: 'department', group: 'Company Structures', icon: 'department', count: 24, titleKey: 'name',
        columns: [
          id('DEPT-', 'Department'), txt('name', 'Name', 'departments', { width: 180 }), list('type', 'Type', ['Department', 'Cost center', 'Business unit']),
          txt('manager', 'Manager', 'people', { width: 170 }), txt('site', 'Site', 'sites', { width: 150 }), num('headcount', 'Headcount', 3, 60), status(['Active', 'Inactive'], [9, 1]),
        ],
      },

      /* ---------------- Data management ---------------- */
      {
        id: 'data-entities', name: 'Data entities', noun: 'data entity', group: 'Data management', icon: 'database', count: 18, titleKey: 'name',
        columns: [
          id('ENT-', 'Entity'), cyc('name', 'Name', ['Customers', 'Vendors', 'Released products', 'Main accounts', 'Employees', 'Sales orders', 'Purchase orders', 'Fixed assets', 'Warehouses', 'Price lists', 'Bank accounts', 'Projects', 'Tax codes', 'Opening balances', 'Bills of materials', 'Vehicles', 'Stores', 'Users'], { width: 200 }),
          list('category', 'Category', ['Master', 'Document', 'Transaction', 'Reference', 'Parameter']), list('area', 'Module', ['Finance', 'Supply chain', 'Sales', 'Human resources', 'Platform'], { width: 140 }),
          num('records', 'Records', 6, 52000), status(['Enabled', 'Disabled'], [9, 1]),
        ],
      },
      {
        id: 'data-templates', name: 'Data templates', noun: 'data template', group: 'Data management', icon: 'template', count: 14, titleKey: 'name',
        columns: [
          id('TPL-', 'Template'), cyc('name', 'Name', ['Customer master import', 'Vendor master import', 'Product catalogue load', 'Opening balances', 'Employee onboarding', 'Price list update', 'Chart of accounts', 'Fixed asset register', 'Open sales orders', 'Open purchase orders', 'Bank accounts', 'Warehouse locations', 'Tax setup', 'Users and roles'], { width: 220 }),
          num('entities', 'Entities', 1, 9), list('format', 'Format', ['Excel', 'CSV', 'XML', 'JSON'], { width: 100 }), txt('owner', 'Owner', 'people', { width: 160 }),
          dt('updated', 'Last updated', -240, 0), status(['Active', 'Draft'], [8, 2]),
        ],
      },
      {
        id: 'migration-history', name: 'Migration history', noun: 'migration run', group: 'Data management', icon: 'history', count: 120, titleKey: 'template', newestFirst: true,
        columns: [
          id('MIG-', 'Run'), list('template', 'Template', ['Customer master import', 'Vendor master import', 'Product catalogue load', 'Opening balances', 'Employee onboarding', 'Price list update'], { width: 210 }),
          list('direction', 'Direction', ['Import', 'Export']), dt('date', 'Run date', -45, 0), num('records', 'Records', 20, 48000), num('errors', 'Errors', 0, 40),
          num('duration', 'Duration (min)', 1, 58, { width: 120 }), status(['Succeeded', 'Partially succeeded', 'Failed', 'Running'], [8, 2, 1, 0.4]),
        ],
        derive: (r) => { if (r['status'] === 'Succeeded') r['errors'] = 0; },
      },

      /* ---------------- Device setup ---------------- */
      {
        id: 'device-list', name: 'Device list', noun: 'device', group: 'Device setup', icon: 'device', count: 64, titleKey: 'name',
        columns: [
          id('DEV-', 'Device'), list('type', 'Type', ['Handheld scanner', 'POS terminal', 'Label printer', 'Network printer', 'Weighing scale', 'Payment terminal'], { width: 160 }),
          pat('name', 'Device name', 'DEV-##-###', { width: 130 }), txt('site', 'Location', 'warehouses', { width: 180 }), pat('serial', 'Serial number', 'SN########', { width: 140 }),
          dt('lastSeen', 'Last seen', -6, 0), status(['Online', 'Offline', 'Maintenance', 'Retired'], [7, 2, 1, 0.4]),
        ],
      },
      {
        id: 'device-logs', name: 'Device logs', noun: 'device log entry', group: 'Device setup', icon: 'log', count: 200, titleKey: 'event', newestFirst: true,
        columns: [
          id('DLG-', 'Entry'), pat('device', 'Device', 'DEV-######'), list('event', 'Event', ['Connected', 'Disconnected', 'Firmware updated', 'Battery low', 'Scan error', 'Paper out'], { width: 160 }),
          dt('date', 'Date', -10, 0), txt('user', 'User', 'people', { width: 160 }), status(['Info', 'Warning', 'Error'], [10, 2, 1]),
        ],
      },
      {
        id: 'device-configuration', name: 'Device configuration', noun: 'device profile', group: 'Device setup', icon: 'sliders', count: 10, titleKey: 'name',
        columns: [
          id('DCF-', 'Profile'), cyc('name', 'Profile', ['Warehouse handheld', 'Receiving dock scanner', 'Store POS terminal', 'Kiosk self-service', 'Label printer 4in', 'Office printer A4', 'Payment terminal', 'Weighbridge scale', 'Fleet tablet', 'Quality lab scale'], { width: 200 }),
          list('type', 'Device type', ['Handheld scanner', 'POS terminal', 'Label printer', 'Network printer', 'Weighing scale', 'Payment terminal'], { width: 160 }),
          num('settings', 'Settings', 6, 40), num('assigned', 'Devices assigned', 1, 30, { width: 140 }), status(['Active', 'Draft'], [8, 2]),
        ],
      },

      /* ---------------- Email setup ---------------- */
      {
        id: 'email-templates', name: 'Email templates', noun: 'email template', group: 'Email setup', icon: 'template', count: 16, titleKey: 'name',
        columns: [
          id('EMT-', 'Template'), cyc('name', 'Name', ['Purchase order to vendor', 'Customer invoice', 'Payment advice', 'Dunning letter 1', 'Dunning letter 2', 'Sales quotation', 'Order confirmation', 'Delivery notification', 'Leave approval', 'Password reset', 'Workflow approval request', 'Statement of account', 'RFQ invitation', 'Supplier onboarding', 'Payslip', 'Welcome new user'], { width: 230 }),
          list('language', 'Language', ['English', 'Arabic'], { width: 110 }), txt('owner', 'Owner', 'people', { width: 160 }), dt('updated', 'Last updated', -200, 0), status(['Active', 'Draft'], [8, 2]),
        ],
      },
      {
        id: 'email-history', name: 'Email history', noun: 'email', group: 'Email setup', icon: 'history', count: 180, titleKey: 'subject', newestFirst: true,
        columns: [
          id('EML-', 'Message'), list('subject', 'Subject', ['Purchase order PO-001142', 'Invoice CINV-001088', 'Payment advice VPAY-001041', 'Reminder: overdue balance', 'Your leave request was approved', 'Quotation QT-001034'], { width: 240 }),
          txt('to', 'Recipient', 'customers', { width: 190 }), dt('date', 'Sent', -14, 0), status(['Sent', 'Queued', 'Failed', 'Bounced'], [12, 1, 0.6, 0.4]),
        ],
      },
      {
        id: 'email-configuration', name: 'Email configuration', noun: 'email account', group: 'Email setup', icon: 'mail', count: 6, titleKey: 'address',
        columns: [
          id('EMA-', 'Account'), cyc('address', 'Sender address', ['no-reply@sis-infinity.ae', 'finance@sis-infinity.ae', 'sales@sis-infinity.ae', 'procurement@sis-infinity.ae', 'hr@sis-infinity.ae', 'alerts@sis-infinity.ae'], { width: 240 }),
          list('provider', 'Provider', ['SMTP', 'Microsoft 365', 'Google Workspace']), pat('server', 'Server', 'smtp.sis-infinity.ae', { width: 180 }),
          num('port', 'Port', 587, 587, { width: 80 }), status(['Verified', 'Pending verification', 'Disabled'], [7, 2, 1]),
        ],
      },

      /* ---------------- Integration ---------------- */
      {
        id: 'integrations', name: 'Integrations', noun: 'integration', group: 'Integration', icon: 'plug', count: 12, titleKey: 'name',
        columns: [
          id('INT-', 'Integration'), cyc('name', 'Name', ['Bank statement feed', 'E-invoicing gateway', 'Payroll provider', 'E-commerce storefront', 'Carrier tracking', 'Customs declaration', 'CRM sync', 'Document storage', 'Exchange rate service', 'Supplier EDI', 'Time and attendance', 'BI warehouse'], { width: 210 }),
          list('protocol', 'Protocol', ['REST', 'SFTP', 'EDI', 'Webhook', 'OData']), list('direction', 'Direction', ['Inbound', 'Outbound', 'Two-way']),
          dt('lastSync', 'Last sync', -3, 0), status(['Connected', 'Degraded', 'Error', 'Disabled'], [7, 1, 1, 0.5]),
        ],
      },
      {
        id: 'endpoints', name: 'Endpoints', noun: 'endpoint', group: 'Integration', icon: 'endpoint', count: 20, titleKey: 'path',
        columns: [
          id('EP-', 'Endpoint'), list('path', 'Path', ['/api/customers', '/api/vendors', '/api/sales-orders', '/api/invoices', '/api/inventory/on-hand', '/api/payments', '/api/employees', '/api/products', '/webhooks/bank', '/webhooks/shipping'], { width: 200 }),
          list('method', 'Method', ['GET', 'POST', 'PUT', 'PATCH'], { width: 90 }), list('auth', 'Authentication', ['OAuth 2.0', 'API key', 'Certificate'], { width: 140 }),
          num('calls', 'Calls (24 h)', 0, 18000, { width: 120 }), status(['Active', 'Throttled', 'Disabled'], [8, 1, 1]),
        ],
      },
      {
        id: 'integration-logs', name: 'Integration logs', noun: 'log entry', group: 'Integration', icon: 'log', count: 200, titleKey: 'integration', newestFirst: true,
        columns: [
          id('MSG-', 'Message'), list('integration', 'Integration', ['Bank statement feed', 'E-invoicing gateway', 'Payroll provider', 'E-commerce storefront', 'Carrier tracking', 'CRM sync'], { width: 200 }),
          list('direction', 'Direction', ['Inbound', 'Outbound']), dt('date', 'Received', -7, 0), num('size', 'Size (KB)', 1, 4200, { width: 100 }), status(['Processed', 'Retrying', 'Failed'], [14, 1, 0.8]),
        ],
      },

      /* ---------------- Report setup ---------------- */
      {
        id: 'report-designer', name: 'Report designer', noun: 'report design', group: 'Report setup', icon: 'designer', count: 14, titleKey: 'name',
        columns: [
          id('LAY-', 'Design'), cyc('name', 'Name', ['Sales invoice A4', 'Sales invoice bilingual', 'Purchase order', 'Delivery note', 'Packing slip', 'Payment voucher', 'Customer statement', 'Quotation', 'Credit note', 'Goods received note', 'Pick list', 'Payslip', 'Cheque layout', 'Tax invoice (VAT)'], { width: 220 }),
          list('format', 'Output', ['PDF', 'Word', 'Excel'], { width: 90 }), list('language', 'Language', ['English', 'Arabic', 'Bilingual'], { width: 110 }),
          txt('owner', 'Designer', 'people', { width: 160 }), dt('updated', 'Last updated', -300, 0), status(['Published', 'Draft'], [8, 2]),
        ],
      },
      {
        id: 'report-mapping', name: 'Report mapping', noun: 'report mapping', group: 'Report setup', icon: 'mapping', count: 20, titleKey: 'document',
        columns: [
          id('MAP-', 'Mapping'), list('document', 'Document', ['Sales invoice', 'Purchase order', 'Delivery note', 'Packing slip', 'Customer statement', 'Payment voucher'], { width: 180 }),
          list('design', 'Report design', ['Sales invoice A4', 'Sales invoice bilingual', 'Purchase order', 'Delivery note', 'Customer statement', 'Payment voucher'], { width: 200 }),
          list('entity', 'Company', ['AE01', 'AE02', 'SA01', 'OM01', 'QA01', 'BH01'], { width: 100 }), list('destination', 'Destination', ['Email', 'Printer', 'Archive', 'Screen']),
          status(['Active', 'Inactive'], [9, 1]),
        ],
      },
      {
        id: 'report-configuration', name: 'Report configuration', noun: 'report setting', group: 'Report setup', icon: 'sliders', count: 12, titleKey: 'name',
        columns: [
          id('RPC-', 'Setting'), cyc('name', 'Setting', ['Company logo on documents', 'Default paper size', 'Amount in words language', 'Show tax breakdown', 'Footer bank details', 'Watermark draft documents', 'Default date format', 'Signature image', 'Barcode type on labels', 'Decimal precision', 'Page numbering', 'Terms and conditions text'], { width: 240 }),
          cyc('value', 'Value', ['On', 'A4', 'English and Arabic', 'On', 'On', 'On', 'DD MMM YYYY', 'Uploaded', 'Code 128', '2 decimals', 'Page X of Y', 'Standard terms 2026'], { width: 170 }),
          dt('updated', 'Last updated', -400, 0), txt('owner', 'Changed by', 'people', { width: 160 }),
        ],
      },

      /* ---------------- Security and Control ---------------- */
      {
        id: 'users', name: 'Users', noun: 'user', group: 'Security and Control', icon: 'user', count: 60, titleKey: 'name',
        columns: [
          id('USR-', 'User ID'), txt('name', 'Name', 'people', { width: 180 }), pat('email', 'Email', 'user#####@sis-infinity.ae', { width: 230 }),
          txt('role', 'Primary role', 'roles', { width: 180 }), dt('lastSignIn', 'Last sign-in', -40, 0), status(['Enabled', 'Disabled', 'Locked'], [8, 1, 0.5]),
        ],
      },
      {
        id: 'role-assign', name: 'Role assign', noun: 'role assignment', group: 'Security and Control', icon: 'user-check', count: 90, titleKey: 'user',
        columns: [
          id('RA-', 'Assignment'), txt('user', 'User', 'people', { width: 180 }), txt('role', 'Role', 'roles', { width: 180 }),
          list('entity', 'Company', ['AE01', 'AE02', 'SA01', 'OM01', 'All companies'], { width: 130 }), dt('assigned', 'Assigned on', -500, 0),
          txt('assignedBy', 'Assigned by', 'people', { width: 160 }), status(['Active', 'Expired', 'Pending approval'], [8, 1, 1]),
        ],
      },
      {
        id: 'duty-rules', name: 'Segregation of duties', noun: 'duty rule', group: 'Security and Control', icon: 'shield', count: 12, titleKey: 'name',
        columns: [
          id('SOD-', 'Rule'), cyc('name', 'Rule', ['Create vendor vs approve vendor payment', 'Post journal vs approve journal', 'Create purchase order vs receive goods', 'Maintain bank accounts vs reconcile bank', 'Create customer vs approve credit limit', 'Run payroll vs approve payroll', 'Adjust inventory vs approve count', 'Create user vs assign roles', 'Issue refund vs approve return', 'Maintain prices vs approve discounts', 'Create asset vs dispose asset', 'Edit tax codes vs file tax return'], { width: 320 }),
          list('severity', 'Severity', ['High', 'Medium', 'Low']), num('conflicts', 'Open conflicts', 0, 6, { width: 120 }), status(['Enforced', 'Monitored', 'Disabled'], [6, 3, 1]),
        ],
      },
      {
        id: 'license-configuration', name: 'License configuration', noun: 'license', group: 'Security and Control', alsoIn: ['System configuration'], icon: 'key', count: 5, titleKey: 'name',
        columns: [
          id('LIC-', 'License'), cyc('name', 'License type', ['Full user', 'Operations user', 'Team member', 'Device', 'Self-service'], { width: 180 }),
          cyc('purchased', 'Purchased', ['60', '40', '120', '80', '300'], { width: 110 }), num('assigned', 'Assigned', 20, 280), dt('renewal', 'Renewal date', 30, 330),
          status(['Active', 'Expiring', 'Over-assigned']),
        ],
        derive: (r, _rng, i) => {
          const total = [60, 40, 120, 80, 300][i]; r['purchased'] = total;
          const used = [58, 41, 96, 71, 212][i]; r['assigned'] = used;
          r['status'] = used > total ? 'Over-assigned' : -daysBetween(String(r['renewal']), TODAY) < 45 ? 'Expiring' : 'Active';
        },
      },
      {
        id: 'security-configuration', name: 'Security configuration', noun: 'security setting', group: 'Security and Control', icon: 'lock', count: 10, titleKey: 'name',
        columns: [
          id('SEC-', 'Setting'), cyc('name', 'Setting', ['Minimum password length', 'Password expiry', 'Two-step sign-in', 'Session timeout', 'Failed sign-ins before lock', 'Allowed sign-in hours', 'IP allow list', 'Single sign-on provider', 'Audit retention', 'Export approval required'], { width: 240 }),
          cyc('value', 'Value', ['12 characters', '90 days', 'Required', '30 minutes', '5 attempts', 'Always', '3 ranges', 'Company directory', '2 years', 'On'], { width: 170 }),
          dt('updated', 'Last updated', -300, 0), txt('owner', 'Changed by', 'people', { width: 160 }),
        ],
      },

      /* ---------------- Tax Setup ---------------- */
      {
        id: 'tax-codes', name: 'Tax codes', noun: 'tax code', group: 'Tax Setup', icon: 'percent', count: 8, titleKey: 'name',
        columns: [
          { key: 'id', label: 'Tax code', type: 'id', gen: { k: 'derived' }, width: 110, readonly: true },
          derived(txt('name', 'Name', 'items', { width: 230 })), derived(pct('rate', 'Rate', 0, 0)), derived(txt('authority', 'Tax authority', 'items', { width: 220 })),
          derived(list('type', 'Type', ['Standard', 'Zero-rated', 'Exempt', 'Reverse charge', 'Out of scope'])), status(['Active', 'Inactive'], [9, 1]),
        ],
        derive: (r, _rng, i) => { const t = TAX_CODES[i]; r['id'] = t[0]; r['name'] = t[1]; r['rate'] = t[2]; r['authority'] = t[3]; r['type'] = t[4]; },
      },
      {
        id: 'tax-groups', name: 'Tax groups', noun: 'tax group', group: 'Tax Setup', icon: 'layers', count: 6, titleKey: 'name',
        columns: [
          id('TG-', 'Tax group'), cyc('name', 'Name', ['Domestic customers', 'GCC customers', 'Export customers', 'Domestic vendors', 'Import vendors', 'Exempt entities'], { width: 200 }),
          cyc('codes', 'Tax codes', ['VAT5', 'VAT5, VAT0-GCC', 'VAT0-EXP', 'VAT5, RC5', 'RC5, IMP5', 'EXEMPT'], { width: 160 }),
          cyc('appliesTo', 'Applies to', ['Customers', 'Customers', 'Customers', 'Vendors', 'Vendors', 'Customers']), status(['Active', 'Inactive'], [9, 1]),
        ],
      },
      {
        id: 'tax-assign', name: 'Tax Assign', noun: 'tax assignment', group: 'Tax Setup', icon: 'assign', count: 40, titleKey: 'party',
        columns: [
          id('TAX-', 'Assignment'), list('partyType', 'Applies to', ['Customer', 'Vendor', 'Item']), txt('party', 'Customer, vendor or item', 'customers', { width: 220 }),
          list('taxGroup', 'Tax group', ['Domestic customers', 'GCC customers', 'Export customers', 'Domestic vendors', 'Import vendors', 'Exempt entities'], { width: 180 }),
          dt('effective', 'Effective from', -600, 0), status(['Active', 'Inactive'], [9, 1]),
        ],
        derive: (r, rng) => {
          const pools: Record<string, readonly string[]> = { Customer: POOLS['customers'], Vendor: POOLS['vendors'], Item: POOLS['items'] };
          const pool = pools[String(r['partyType'])]; r['party'] = pool[Math.floor(rng() * pool.length)];
          r['taxGroup'] = r['partyType'] === 'Vendor' ? (rng() < 0.7 ? 'Domestic vendors' : 'Import vendors') : r['partyType'] === 'Item' ? 'Domestic customers' : r['taxGroup'];
        },
      },

      /* ---------------- System configuration ---------------- */
      {
        id: 'features', name: 'Feature management', noun: 'feature', group: 'System configuration', icon: 'toggle', count: 12, titleKey: 'name',
        columns: [
          id('FEAT-', 'Feature'), cyc('name', 'Name', ['Infinity AI insights', 'Bilingual documents', 'Mobile approvals', 'Advanced warehouse waves', 'Electronic invoicing', 'Credit card reconciliation', 'Project budgeting', 'Cash flow forecasting', 'Supplier collaboration', 'Retail loyalty', 'Fleet telematics', 'Predictive maintenance'], { width: 230 }),
          list('module', 'Area', ['Platform', 'Finance', 'Supply chain', 'Sales', 'Operations'], { width: 130 }), dt('available', 'Available since', -400, 0), status(['Enabled', 'Disabled', 'Preview'], [6, 3, 1]),
        ],
      },
      {
        id: 'batch-jobs', name: 'Batch jobs', noun: 'batch job', group: 'System configuration', icon: 'batch', count: 40, titleKey: 'description',
        columns: [
          id('BJ-', 'Job'), list('description', 'Description', ['Nightly material planning', 'Post vendor invoices', 'Bank statement import', 'Recalculate inventory', 'Send dunning letters', 'Refresh analytics models', 'Archive audit log'], { width: 220 }),
          list('recurrence', 'Recurrence', ['Hourly', 'Daily', 'Weekly']), dt('next', 'Next run', 0, 7), num('duration', 'Last run (min)', 1, 95, { width: 120 }),
          status(['Waiting', 'Executing', 'Ended', 'Error'], [4, 1, 5, 0.6]),
        ],
      },
      {
        id: 'system-configuration', name: 'System configuration', noun: 'system setting', group: 'System configuration', icon: 'settings', count: 12, titleKey: 'name',
        columns: [
          id('SYS-', 'Setting'), cyc('name', 'Setting', ['Base currency', 'Default language', 'Time zone', 'Week starts on', 'Default company', 'Fiscal year start', 'Number sequence scope', 'Attachment size limit', 'Decimal separator', 'Date format', 'Help and support link', 'Maintenance window'], { width: 220 }),
          cyc('value', 'Value', ['AED', 'English (UAE)', 'Asia/Dubai (UTC+04:00)', 'Monday', 'AE01', 'January', 'Per company', '25 MB', 'Period', 'DD MMM YYYY', 'support.sis-infinity.ae', 'Friday 01:00–03:00'], { width: 220 }),
          dt('updated', 'Last updated', -500, 0), txt('owner', 'Changed by', 'people', { width: 160 }),
        ],
      },
    ],
    workspace: {
      name: 'System health',
      kpis: [
        { label: 'Enabled users', page: 'users', agg: 'count', where: { field: 'status', in: ['Enabled'] }, fmt: 'number' },
        { label: 'Batch jobs in error', page: 'batch-jobs', agg: 'count', where: { field: 'status', in: ['Error'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Integration errors', page: 'integrations', agg: 'count', where: { field: 'status', in: ['Error', 'Degraded'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Failed migrations (45 days)', page: 'migration-history', agg: 'count', where: { field: 'status', in: ['Failed'] }, fmt: 'number', goodWhen: 'down' },
      ],
      trend: { page: 'integration-logs', date: 'date', value: 'id', label: 'Integration messages' },
      breakdown: { page: 'integrations', field: 'status', label: 'Integrations by status' },
      actions: { page: 'batch-jobs', field: 'status', in: ['Error'], label: 'Batch jobs in error' },
    },
  },
  {
    id: 'warehouse-management', name: 'Warehouse management', icon: 'warehouse',
    summary: 'Inbound loads, outbound waves, warehouse work and locations.',
    pages: [
      {
        id: 'warehouse-work', name: 'Warehouse work', noun: 'work order', group: 'Transactions', count: 200, titleKey: 'location',
        columns: [
          id('WRK-', 'Work ID'), list('type', 'Work type', ['Pick', 'Put away', 'Replenishment', 'Count']), txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }),
          pat('location', 'Location', 'A-0#-0#', { width: 100 }), txt('worker', 'Worker', 'people', { width: 160 }), num('qty', 'Quantity', 1, 480),
          dt('date', 'Created', -10, 0), status(['Open', 'In progress', 'Closed', 'Cancelled'], [3, 2, 6, 0.4]),
        ],
      },
      {
        id: 'inbound-loads', name: 'Inbound loads', noun: 'inbound load', group: 'Transactions', count: 70, titleKey: 'vendor',
        columns: [
          id('LOAD-', 'Load'), txt('vendor', 'Vendor', 'vendors', { width: 220 }), pat('po', 'Purchase order', 'PO-######'), dt('expected', 'Expected', -7, 14),
          num('pallets', 'Pallets', 1, 33), txt('dock', 'Dock', 'docks', { width: 120 }), status(['Expected', 'Arrived', 'Receiving', 'Received'], [3, 1, 1, 5]),
        ],
      },
      {
        id: 'outbound-waves', name: 'Outbound waves', noun: 'wave', group: 'Transactions', count: 60, titleKey: 'warehouse',
        columns: [
          id('WAVE-', 'Wave'), txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }), dt('date', 'Created', -14, 0), num('orders', 'Orders', 2, 60),
          num('lines', 'Lines', 10, 900), status(['Created', 'Released', 'Picking', 'Packed', 'Shipped'], [1, 2, 2, 1, 5]),
        ],
      },
      {
        id: 'locations', name: 'Locations', noun: 'location', group: 'Setup', count: 120, titleKey: 'warehouse',
        columns: [
          pat('id', 'Location', 'A-##-0#', { type: 'id', width: 110, readonly: true }), txt('warehouse', 'Warehouse', 'warehouses', { width: 180 }),
          list('zone', 'Zone', ['Bulk', 'Pick face', 'Cold', 'Staging', 'Returns']), list('profile', 'Profile', ['Pallet', 'Shelf', 'Floor']), pct('fill', 'Fill', 0, 100),
          status(['Available', 'Full', 'Blocked']),
        ],
        derive: (r, rng) => { if (rng() < 0.05) { r['status'] = 'Blocked'; return; } r['status'] = Number(r['fill']) > 92 ? 'Full' : 'Available'; },
      },
    ],
    workspace: {
      name: 'Warehouse operations',
      kpis: [
        { label: 'Open work', page: 'warehouse-work', agg: 'count', where: { field: 'status', in: ['Open', 'In progress'] }, fmt: 'number', goodWhen: 'down' },
        { label: 'Loads expected', page: 'inbound-loads', agg: 'count', where: { field: 'status', in: ['Expected', 'Arrived'] }, fmt: 'number' },
        { label: 'Waves picking', page: 'outbound-waves', agg: 'count', where: { field: 'status', in: ['Released', 'Picking'] }, fmt: 'number' },
        { label: 'Average location fill', page: 'locations', agg: 'avg', field: 'fill', fmt: 'percent' },
      ],
      trend: { page: 'warehouse-work', date: 'date', value: 'qty', label: 'Units handled' },
      breakdown: { page: 'warehouse-work', field: 'type', label: 'Work by type' },
      actions: { page: 'warehouse-work', field: 'status', in: ['Open'], label: 'Unassigned work' },
    },
  },
];

/* Name lists referenced by derive hooks (hooks run lazily, after module init). */
const VENDOR_NAMES = POOLS['vendors'];
const CUSTOMER_NAMES = POOLS['customers'];
const ITEM_NAMES = POOLS['items'];
const BANKS = POOLS['banks'];
const CATEGORIES = POOLS['categories'];
const WORK_CENTERS = POOLS['workCenters'];
const PROJECT_NAMES = POOLS['projects'];
const STORES = POOLS['stores'];
const ROLES = POOLS['roles'];
export const LEGAL_ENTITIES: [string, string, string, string, string][] = [
  ['AE01', 'SIS Gulf Trading LLC', 'United Arab Emirates', 'AED', 'Fujairah'],
  ['AE02', 'SIS Industrial Services FZE', 'United Arab Emirates', 'AED', 'Dubai'],
  ['SA01', 'SIS Arabia Trading Co.', 'Saudi Arabia', 'SAR', 'Riyadh'],
  ['OM01', 'SIS Oman LLC', 'Oman', 'OMR', 'Muscat'],
  ['QA01', 'SIS Qatar WLL', 'Qatar', 'QAR', 'Doha'],
  ['BH01', 'SIS Bahrain WLL', 'Bahrain', 'BHD', 'Manama'],
];
const HIERARCHY: [string, string, string, number][] = [
  ['Legal', 'SIS Group Holding', '—', 0], ['Legal', 'SIS Gulf Trading LLC', 'SIS Group Holding', 1], ['Legal', 'SIS Industrial Services FZE', 'SIS Group Holding', 1],
  ['Legal', 'SIS Arabia Trading Co.', 'SIS Group Holding', 1], ['Legal', 'SIS Oman LLC', 'SIS Group Holding', 1], ['Legal', 'SIS Qatar WLL', 'SIS Group Holding', 1],
  ['Legal', 'SIS Bahrain WLL', 'SIS Group Holding', 1], ['Operational', 'Trading division', 'SIS Group Holding', 1], ['Operational', 'Industrial services division', 'SIS Group Holding', 1],
  ['Operational', 'Fujairah plant', 'Industrial services division', 2], ['Operational', 'Jebel Ali DC', 'Trading division', 2], ['Reporting', 'UAE region', 'SIS Group Holding', 1],
  ['Reporting', 'KSA region', 'SIS Group Holding', 1], ['Reporting', 'Lower Gulf region', 'SIS Group Holding', 1], ['Reporting', 'Group eliminations', 'SIS Group Holding', 1],
];
const TAX_CODES: [string, string, number, string, string][] = [
  ['VAT5', 'Standard rated 5%', 5, 'Federal Tax Authority (UAE)', 'Standard'],
  ['VAT0-EXP', 'Zero-rated exports', 0, 'Federal Tax Authority (UAE)', 'Zero-rated'],
  ['VAT0-GCC', 'Zero-rated intra-GCC supply', 0, 'Federal Tax Authority (UAE)', 'Zero-rated'],
  ['EXEMPT', 'Exempt supplies', 0, 'Federal Tax Authority (UAE)', 'Exempt'],
  ['RC5', 'Reverse charge 5%', 5, 'Federal Tax Authority (UAE)', 'Reverse charge'],
  ['IMP5', 'Import VAT 5%', 5, 'Federal Tax Authority (UAE)', 'Standard'],
  ['KSA15', 'Saudi standard rated 15%', 15, 'Zakat, Tax and Customs Authority (KSA)', 'Standard'],
  ['OOS', 'Out of scope', 0, 'Federal Tax Authority (UAE)', 'Out of scope'],
];

export const MODULE_MAP = new Map(MODULES.map((m) => [m.id, m]));

const DEFAULT_MENUS = ['Transactions', 'Masters', 'Inquiries', 'Setup'];
const MENU_ICONS: Record<string, string> = { Transactions: 'file', Masters: 'database', Inquiries: 'inquiry', Setup: 'sliders' };

/** Icon for a page in the module menu: its own, else one for its menu. */
export function pageIcon(p: PageDef): string { return p.icon ?? MENU_ICONS[p.group] ?? 'file'; }

/** An entry inside a menu: a page, or a sub-menu (e.g. Setup > Dimension) holding its own pages. */
export type MenuItem =
  | { kind: 'page'; page: PageDef }
  | { kind: 'sub'; name: string; key: string; pages: PageDef[] };

/** Key used to open or close a sub-menu, e.g. "Setup/Dimension". */
export const subMenuKey = (menu: string, sub: string) => `${menu}/${sub}`;

/** A menu's entries in order: pages first, then each sub-menu with its pages. */
export function menuItems(menu: string, pages: PageDef[]): MenuItem[] {
  const own = (p: PageDef) => (p.group === menu ? p.subgroup : undefined);
  const items: MenuItem[] = pages.filter((p) => !own(p)).map((page) => ({ kind: 'page', page }));
  for (const name of [...new Set(pages.map(own).filter((x): x is string => !!x))]) {
    items.push({ kind: 'sub', name, key: subMenuKey(menu, name), pages: pages.filter((p) => own(p) === name) });
  }
  return items;
}

/** A module's menus in display order, each with its pages; empty menus are left out. */
export function menuGroups(m: ModuleDef): { name: string; pages: PageDef[] }[] {
  const order = m.menus ?? DEFAULT_MENUS;
  const extra = [...new Set(m.pages.map((p) => p.group))].filter((g) => !order.includes(g));
  const listed = m.pages.filter((p) => p.inMenu !== false);
  return [...order, ...extra].map((name) => ({ name, pages: listed.filter((p) => p.group === name || p.alsoIn?.includes(name)) })).filter((g) => g.pages.length);
}

export function findPage(moduleId: string, pageId: string): PageDef | undefined {
  return MODULE_MAP.get(moduleId)?.pages.find((p) => p.id === pageId);
}

export const STATUS_TONES: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = (() => {
  const t: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {};
  const set = (tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral', s: string) => s.split('|').forEach((x) => (t[x] = tone));
  set('success', 'Active|Approved|Posted|Paid|Completed|Received|Delivered|Reconciled|Matched|Passed|Enabled|In service|Running|Valid|Available|Won|Published|Filled|On track|In stock|Verified|Applied|Credited|Awarded|Released|Invoiced|Ended|Shipped|Success|Reported finished|Closed|Succeeded|Online|Connected|Processed|Enforced|Ready|Compliant');
  set('warning', 'In Review|Phase-Out|Pending approval|On hold|Low stock|Expiring|At risk|In review|Under review|Partially paid|Partially received|Suggested match|Probation|Promise to pay|Paused|Unapplied|Delayed|Draft|Idle|Under maintenance|In workshop|Vacant|Shortlisted|Returned|Major|High|Expected|Arrived|Partially succeeded|Degraded|Retrying|Monitored|Pending verification|Paper out|Maintenance|Queued|Preview|Warning|Over-licensed');
  set('danger', 'Blocked|Overdue|Rejected|Failed|Error|Out of stock|Expired|Locked|Down|Off track|Flagged|Exception|Escalated|Critical|Denied|Out of service|Unmatched|Declined|Voided|Offline|Bounced|Under-licensed');
  set('info', 'Submitted|In progress|Sent|In transit|Scheduled|Picking|Started|Executing|Confirmed|Contacted|Investigating|Corrective action|Counting|Receiving|Reconciling|Imported|Calculated|Committed|Planned|Created|Loaded|Packed|Proposal|New|Open order|Bids received|Interviewing|Medium|Waiting|Open|Running');
  return t;
})();

// Statuses whose meaning depends on the entity: "Open" is neutral for invoices, "Released" neutral for holds.
export function toneFor(value: unknown): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  return STATUS_TONES[String(value)] ?? 'neutral';
}
