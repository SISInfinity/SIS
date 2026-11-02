/**
 * Sample released products: the 18 products from Global Products plus a service, a kit, a variant master
 * and a hazardous consumable. Used by demo mode and to seed the database, so both start with the same data.
 */
import {
  ATP_RULES, BRANDS, CATEGORIES, COST_GROUPS, DIMENSION_VALUES, ITEM_CATEGORY_MAP, NUMBER_SEQS, PARTIES, PLANNERS, POSTING_GROUPS,
  PRICE_GROUPS, PROC_CATEGORIES, PROFIT_CENTERS, ROUTES, BOMS, SALES_CATEGORIES, SCHEDULERS, STORAGE_DIM_GROUPS, BUYER_GROUPS, TAX_GROUPS,
  DISCOUNT_GROUPS, VARIANT_DIM_GROUPS, VENDORS, WAREHOUSES, LOCATIONS, type VariantDimension, companyFacts, sitesOf,
} from './product-masters';
import { type Lifecycle, type ReleasedProduct, blankProduct, formatNumber, iso, variantCode, variantName } from './product-data';
import { normalize, withCheckDigit } from './product-rules';

const id = (rows: { id: number; code: string }[], code: string) => rows.find((r) => r.code === code)!.id;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

interface Sample {
  name: string; cat: string; leaf: string; proc: string; sales: string; brand: string; mfr: string; part: string; hs: string; origin: string;
  uom: string; net: number; gross: number; dims: [number, number, number]; price: number | null; cost: number; vendor: string; vendor2?: string;
  attrs: Record<string, string>; tags: string; desc: string;
  status?: Lifecycle; make?: { bom: string; route: string; lead: number }; purchUom?: [string, number]; pack?: [string, string, number][];
  extra?: (d: ReleasedProduct) => void;
}

const S: Sample[] = [
  { name: 'Steel rebar 12mm', cat: 'RM', leaf: 'C-RAW-MET', proc: 'PRC-DIR-RAW', sales: 'SLS-IND-CON', brand: 'BR-DUNE', mfr: 'MFR-EST', part: 'B500B-12-12M', hs: '72142000', origin: 'AE',
    uom: 'PCS', net: 10.66, gross: 10.7, dims: [1200, 1.2, 1.2], price: 38.5, cost: 31.2, vendor: 'V-1001', attrs: { grade: 'B500B', diameter: '12', finish: 'Black' },
    tags: 'rebar, reinforcement, steel bar', desc: 'Deformed high-yield reinforcing bar, 12 mm, 12 m length, to BS 4449 grade B500B.', pack: [['Each', 'PCS', 1], ['Pallet', 'PAL', 200]] },
  { name: 'Copper cable 4mm²', cat: 'TRD', leaf: 'C-ELE-CAB', proc: 'PRC-DIR-CMP', sales: 'SLS-IND-CON', brand: 'BR-CORAL', mfr: 'MFR-NOOR', part: 'NC-4-PVC-100', hs: '85444990', origin: 'AE',
    uom: 'ROLL', net: 4.8, gross: 5.1, dims: [32, 32, 9], price: 189, cost: 142, vendor: 'V-1002', attrs: { conductor: 'Copper', section: '4', voltage: '450/750 V', insulation: 'PVC' },
    tags: 'cable, wire, single core', desc: 'Single-core copper conductor, PVC insulated, 100 m roll.', pack: [['Each', 'ROLL', 1], ['Case', 'CTN', 10]] },
  { name: 'PVC pipe 110mm', cat: 'TRD', leaf: 'C-RAW-POL', proc: 'PRC-DIR-RAW', sales: 'SLS-IND-UTL', brand: 'BR-DUNE', mfr: 'MFR-APC', part: 'APC-110-6M', hs: '39172300', origin: 'SA',
    uom: 'PCS', net: 9.4, gross: 9.4, dims: [600, 11, 11], price: 64, cost: 46.5, vendor: 'V-1003', attrs: { model: 'PN10 110 x 6 m', material: 'Composite' },
    tags: 'pipe, drainage, uPVC', desc: 'uPVC pressure pipe, 110 mm, PN10, 6 m length.' },
  { name: 'LED panel 60x60', cat: 'TRD', leaf: 'C-ELE-LGT', proc: 'PRC-DIR-CMP', sales: 'SLS-RET-HW', brand: 'BR-CORAL', mfr: 'MFR-BLI', part: 'BLI-P6060-40', hs: '94054200', origin: 'CN',
    uom: 'EA', net: 2.6, gross: 3.2, dims: [62, 62, 4], price: 95, cost: 58, vendor: 'V-1004', attrs: { watts: '40', cct: '4000 K', ip: 'IP20' },
    tags: 'led, ceiling, light, panel', desc: 'Recessed LED panel, 600 x 600 mm, 40 W, 4000 K, flicker-free driver.', pack: [['Each', 'EA', 1], ['Case', 'CTN', 4]],
    extra: (d) => { d.salesChannels = ['B2B', 'B2C', 'eCommerce']; d.warrantyMonths = 24; } },
  { name: 'Hydraulic pump HP-200', cat: 'FG', leaf: 'C-MEC-PMP', proc: 'PRC-DIR-CMP', sales: 'SLS-IND-MFG', brand: 'BR-FALCON', mfr: 'MFR-SIS', part: 'SIS-HP200-B', hs: '84137000', origin: 'AE',
    uom: 'EA', net: 38, gross: 46, dims: [62, 40, 44], price: 6850, cost: 4920, vendor: 'V-1005', attrs: { model: 'HP-200', material: 'Cast iron', power: '5.5' },
    tags: 'pump, hydraulic, centrifugal', desc: 'Centrifugal hydraulic pump, 5.5 kW, cast-iron casing, tested to 16 bar.', make: { bom: 'BOM-000101', route: 'RT-000201', lead: 12 },
    extra: (d) => { d.valuationMethod = 'Standard'; d.warrantyMonths = 18; d.serialControl = 'On Receipt'; d.salesChannels = ['B2B', 'Export']; } },
  { name: 'Bearing 6204-2RS', cat: 'SPARE', leaf: 'C-MEC-BRG', proc: 'PRC-IND-MRO', sales: 'SLS-IND-MFG', brand: 'BR-FALCON', mfr: 'MFR-PBL', part: '6204-2RS-C3', hs: '84821000', origin: 'DE',
    uom: 'PCS', net: 0.11, gross: 0.12, dims: [5, 5, 2], price: null, cost: 14.5, vendor: 'V-1006', attrs: { model: '6204-2RS', material: 'Carbon steel' },
    tags: 'bearing, ball bearing, sealed', desc: 'Deep-groove ball bearing, rubber sealed both sides, C3 clearance.', purchUom: ['BOX', 10] },
  { name: 'Safety helmet Class E', cat: 'TRD', leaf: 'C-PPE-HEAD', proc: 'PRC-IND-PPE', sales: 'SLS-RET-HW', brand: 'BR-SHIELD', mfr: 'MFR-GSP', part: 'GSP-HE-200', hs: '65061000', origin: 'IN',
    uom: 'EA', net: 0.38, gross: 0.45, dims: [30, 24, 16], price: 42, cost: 21, vendor: 'V-1007', attrs: { standard: 'EN 397', size: 'One size', colour: 'White' },
    tags: 'helmet, hard hat, ppe', desc: 'Class E electrical safety helmet with 6-point harness and ratchet adjustment.', pack: [['Each', 'EA', 1], ['Case', 'CTN', 20]],
    extra: (d) => { d.salesChannels = ['B2B', 'POS']; } },
  { name: 'Industrial gloves L', cat: 'TRD', leaf: 'C-PPE-HAND', proc: 'PRC-IND-PPE', sales: 'SLS-RET-HW', brand: 'BR-SHIELD', mfr: 'MFR-GSP', part: 'GSP-NT-L', hs: '61161000', origin: 'IN',
    uom: 'PR', net: 0.08, gross: 0.09, dims: [26, 12, 2], price: 9.5, cost: 4.2, vendor: 'V-1007', attrs: { standard: 'EN 388', size: 'L', colour: 'Blue' },
    tags: 'gloves, nitrile, hand protection', desc: 'Nitrile-coated work gloves, size L, cut level 3.', status: 'Phase-Out' },
  { name: 'Pallet wrap 23µ', cat: 'PKG', leaf: 'C-PKG-FLM', proc: 'PRC-IND-PKG', sales: 'SLS-IND-MFG', brand: 'BR-INF', mfr: 'MFR-PRI', part: 'PR-SW-23-500', hs: '39201000', origin: 'AE',
    uom: 'ROLL', net: 2.4, gross: 2.6, dims: [50, 10, 10], price: null, cost: 18, vendor: 'V-1008', attrs: { material: 'LLDPE', thickness: '23' },
    tags: 'stretch film, wrap', desc: 'Cast stretch film, 23 µm, 500 mm x 300 m.' },
  { name: 'Corrugated box 40x30', cat: 'PKG', leaf: 'C-PKG-BOX', proc: 'PRC-IND-PKG', sales: 'SLS-IND-MFG', brand: 'BR-INF', mfr: 'MFR-PRI', part: 'PR-BX-4030', hs: '48191000', origin: 'AE',
    uom: 'PCS', net: 0.32, gross: 0.32, dims: [40, 30, 30], price: null, cost: 2.1, vendor: 'V-1008', attrs: { material: 'Corrugated board' },
    tags: 'box, carton', desc: 'Double-wall corrugated shipping box, 400 x 300 x 300 mm.', purchUom: ['BOX', 25] },
  { name: 'Lubricant ISO 46', cat: 'CONS', leaf: 'C-CON-LUB', proc: 'PRC-IND-MRO', sales: 'SLS-IND-MFG', brand: 'BR-GULF', mfr: 'MFR-GLU', part: 'GL-HYD46-20', hs: '27101981', origin: 'AE',
    uom: 'EA', net: 17.4, gross: 18.6, dims: [30, 23, 35], price: 210, cost: 152, vendor: 'V-1009', attrs: { spec: 'ISO VG 46 hydraulic oil', pack: '20 L pail' },
    tags: 'oil, hydraulic, lubricant', desc: 'Anti-wear hydraulic oil, ISO VG 46, 20 L pail.',
    extra: (d) => { d.isBatchTracked = true; d.batchSeqId = id(NUMBER_SEQS, 'SEQ-BATCH'); d.shelfLifeDays = 1825; d.minRemShelfDays = 365; d.tempMin = 5; d.tempMax = 40; d.isSellable = true; d.salesTaxGroupId = TAX_GROUPS[0].id; d.baseSalesPrice = 210;
      for (const s of Object.values(d.sites)) s.pickingStrategy = 'FEFO'; } },
  { name: 'Control valve DN50', cat: 'TRD', leaf: 'C-MEC-PMP', proc: 'PRC-DIR-CMP', sales: 'SLS-IND-UTL', brand: 'BR-FALCON', mfr: 'MFR-FCV', part: 'FCV-DN50-PN16', hs: '84818090', origin: 'DE',
    uom: 'EA', net: 12.5, gross: 14, dims: [30, 20, 28], price: 1450, cost: 980, vendor: 'V-1012', attrs: { model: 'DN50 PN16 globe', material: 'Stainless steel' },
    tags: 'valve, control, globe', desc: 'Pneumatic globe control valve, DN50, PN16, stainless trim.', extra: (d) => { d.serialControl = 'On Receipt'; } },
  { name: 'Air filter AF-310', cat: 'SPARE', leaf: 'C-MEC-FLT', proc: 'PRC-IND-MRO', sales: 'SLS-IND-MFG', brand: 'BR-FALCON', mfr: 'MFR-PBL', part: 'AF-310', hs: '', origin: '',
    uom: 'EA', net: 0.9, gross: 1.1, dims: [31, 31, 18], price: null, cost: 66, vendor: 'V-1006', attrs: { spec: 'F7 panel filter', pack: 'Single' },
    tags: 'filter, air, hvac', desc: 'Intake air filter cartridge for compressors and gensets.', status: 'Draft' },
  { name: 'Circuit breaker 32A', cat: 'TRD', leaf: 'C-ELE-SWG', proc: 'PRC-DIR-CMP', sales: 'SLS-RET-HW', brand: 'BR-CORAL', mfr: 'MFR-SWC', part: 'SC-MCB-C32-1P', hs: '85362000', origin: 'TR',
    uom: 'EA', net: 0.12, gross: 0.14, dims: [9, 2, 8], price: 24, cost: 11.5, vendor: 'V-1011', attrs: { rating: '32', poles: '1P', standard: 'IEC 60898' },
    tags: 'mcb, breaker, switchgear', desc: 'Miniature circuit breaker, type C, 32 A, 1 pole, 6 kA.', pack: [['Each', 'EA', 1], ['Inner', 'BOX', 12]],
    extra: (d) => { d.salesChannels = ['B2B', 'POS', 'eCommerce']; } },
  { name: 'Thermal paper roll', cat: 'CONS', leaf: 'C-CON-PAP', proc: 'PRC-IND-MRO', sales: 'SLS-RET-HW', brand: 'BR-INF', mfr: 'MFR-PRI', part: 'PR-TP-80', hs: '48114100', origin: 'AE',
    uom: 'ROLL', net: 0.25, gross: 0.26, dims: [8, 8, 8], price: 3.5, cost: 1.4, vendor: 'V-1008', attrs: { spec: '80 mm x 80 m, 55 gsm' },
    tags: 'paper, pos roll, receipt', desc: 'Thermal receipt roll, 80 mm x 80 m, BPA free.', status: 'In Review', purchUom: ['CTN', 50],
    extra: (d) => { d.isSellable = true; d.salesTaxGroupId = TAX_GROUPS[0].id; d.baseSalesPrice = 3.5; d.salesChannels = ['B2B', 'POS']; } },
  { name: 'Packaging tape 48mm', cat: 'PKG', leaf: 'C-PKG-FLM', proc: 'PRC-IND-PKG', sales: 'SLS-IND-MFG', brand: 'BR-INF', mfr: 'MFR-PRI', part: 'PR-TP48-66', hs: '39191000', origin: 'AE',
    uom: 'ROLL', net: 0.29, gross: 0.3, dims: [11, 11, 5], price: null, cost: 3.1, vendor: 'V-1008', attrs: { material: 'BOPP', thickness: '45' },
    tags: 'tape, sealing', desc: 'Clear BOPP sealing tape, 48 mm x 66 m.', status: 'Blocked' },
  { name: 'Gear motor 1.5kW', cat: 'SFG', leaf: 'C-MEC-PMP', proc: 'PRC-DIR-CMP', sales: 'SLS-IND-MFG', brand: 'BR-FALCON', mfr: 'MFR-SIS', part: 'SIS-GM15', hs: '85015200', origin: 'AE',
    uom: 'EA', net: 21, gross: 24, dims: [45, 25, 25], price: null, cost: 1180, vendor: 'V-1010', attrs: { model: 'GM-15', material: 'Cast iron', power: '1.5' },
    tags: 'motor, gearbox', desc: 'Helical gear motor, 1.5 kW, 4-pole, ratio 20:1.', make: { bom: 'BOM-000102', route: 'RT-000202', lead: 8 },
    extra: (d) => { d.valuationMethod = 'Standard'; } },
  { name: 'Stainless sheet 2mm', cat: 'RM', leaf: 'C-RAW-MET', proc: 'PRC-DIR-RAW', sales: 'SLS-IND-MFG', brand: 'BR-DUNE', mfr: 'MFR-EST', part: 'SS304-2-1225', hs: '72193400', origin: 'AE',
    uom: 'KG', net: 1, gross: 1, dims: [244, 122, 0.2], price: null, cost: 14.8, vendor: 'V-1001', attrs: { grade: '304', diameter: '2', finish: '2B mill' },
    tags: 'stainless, sheet, 304', desc: 'Stainless steel sheet, grade 304, 2 mm, 2440 x 1220 mm, 2B finish.',
    extra: (d) => { d.isCatchWeight = true; d.secondaryUom = 'PCS'; d.uomConv.push({ id: 'cv-pcs', fromUom: 'PCS', toUom: 'KG', factor: 47.6 }); } },
  /* Extra examples */
  { name: 'Hi-vis work vest', cat: 'FG', leaf: 'C-PPE-WEAR', proc: 'PRC-IND-PPE', sales: 'SLS-RET-HW', brand: 'BR-SHIELD', mfr: 'MFR-SIS', part: 'SIS-HV-VEST', hs: '62113300', origin: 'AE',
    uom: 'EA', net: 0.15, gross: 0.18, dims: [30, 25, 2], price: 18, cost: 7.2, vendor: 'V-1007', attrs: { standard: 'EN ISO 20471', size: 'M' },
    tags: 'vest, hi-vis, workwear', desc: 'High-visibility vest, class 2, with ID pocket.', make: { bom: 'BOM-000106', route: 'RT-000205', lead: 5 },
    extra: (d) => {
      d.productSubtype = 'Product master'; d.variantTech = 'Predefined'; d.variantDimGroupId = id(VARIANT_DIM_GROUPS, 'SIZE-COLOR');
      d.variantNameRule = '{Name} - {Color} - {Size}'; d.salesChannels = ['B2B', 'POS'];
      const allowed: [VariantDimension, string[]][] = [['Size', ['M', 'L', 'XL']], ['Color', ['YEL', 'ORG']]];
      for (const [dim, vals] of allowed) for (const [code] of DIMENSION_VALUES[dim]) d.dimValues.push({ id: `dv-${dim}-${code}`, dimension: dim, value: code, allowed: vals.includes(code) });
      let n = 0;
      for (const color of ['YEL', 'ORG']) for (const size of ['M', 'L', 'XL']) {
        const dims = { Color: color, Size: size };
        d.variants.push({ id: `var-${color}-${size}`, variantCode: '', variantName: '', variantGtin: withCheckDigit(`629100${String(5100 + n++).padStart(6, '0')}`), variantStatus: 'Inherit', variantPriceAdj: size === 'XL' ? 1.5 : 0, variantWeight: null, dims });
      }
    } },
  { name: 'First-aid kit, workplace', cat: 'KIT', leaf: 'C-PPE-WEAR', proc: 'PRC-IND-PPE', sales: 'SLS-RET-HW', brand: 'BR-SHIELD', mfr: 'MFR-SIS', part: 'SIS-FAK-25', hs: '62113300', origin: 'AE',
    uom: 'SET', net: 1.1, gross: 1.4, dims: [28, 20, 9], price: 145, cost: 76, vendor: 'V-1010', attrs: { standard: 'ANSI Z89.1', size: 'One size' },
    tags: 'first aid, kit, safety', desc: 'Workplace first-aid kit for up to 25 people, wall-mountable case.', make: { bom: 'BOM-000105', route: 'RT-000204', lead: 3 },
    extra: (d) => { d.valuationMethod = 'Standard'; d.salesChannels = ['B2B', 'POS']; } },
  { name: 'Aerosol cleaner 400ml', cat: 'CONS', leaf: 'C-CON-LUB', proc: 'PRC-IND-MRO', sales: 'SLS-IND-MFG', brand: 'BR-GULF', mfr: 'MFR-GLU', part: 'GL-AC-400', hs: '27101981', origin: 'AE',
    uom: 'EA', net: 0.4, gross: 0.48, dims: [7, 7, 22], price: null, cost: 9.8, vendor: 'V-1009', attrs: { spec: 'Contact cleaner, non-chlorinated', pack: '400 ml can' },
    tags: 'aerosol, cleaner, contact', desc: 'Fast-drying electrical contact cleaner in a 400 ml aerosol.', purchUom: ['CTN', 24],
    extra: (d) => { d.isHazardous = true; d.unNumber = 'UN1950'; d.isBatchTracked = true; d.batchSeqId = id(NUMBER_SEQS, 'SEQ-LOT'); d.shelfLifeDays = 1095; d.tempMin = 5; d.tempMax = 35;
      d.certs.push({ id: 'ct-sds', certType: 'GSO', certNo: 'GSO-150-AC400', issuer: 'GCC Standardization Organization', validFrom: '2024-01-15', expiry: '2026-11-20', docId: '' }); } },
  { name: 'Installation and commissioning', cat: 'SRV', leaf: 'C-SRV-INS', proc: 'PRC-SRV', sales: 'SLS-SRV', brand: '', mfr: '', part: '', hs: '', origin: '',
    uom: 'H', net: 0, gross: 0, dims: [0, 0, 0], price: 320, cost: 0, vendor: '', attrs: { scope: 'On-site installation, start-up and handover of pumps and panels' },
    tags: 'service, installation, commissioning', desc: 'Field engineer time for installation, commissioning and handover, charged per hour.' },
];

const BOM_IDS = (code: string) => id(BOMS, code);
const leafSite = (company: string) => sitesOf(company).map((s) => String(s.id));

/** The sample products as released to each company. */
export function sampleProducts(today: Date): ReleasedProduct[] {
  const out: ReleasedProduct[] = [];
  const counters = new Map<string, number>();
  S.forEach((x, i) => {
    const n = (counters.get(x.cat) ?? 10) + 1;
    counters.set(x.cat, n);
    const code = formatNumber(x.cat, n);
    const companies = i < 8 ? ['AE01', 'AE02', 'SA01'].slice(0, i < 5 ? 3 : 2) : ['AE01'];
    const gtin = x.cat === 'SRV' ? '' : withCheckDigit(`629100${String(1000 + i * 7).padStart(6, '0')}`);
    for (const company of companies) out.push(build(x, i, code, gtin, company, today));
  });
  for (const p of out) if (p.productName === 'Industrial gloves L') p.changeReason = 'Being replaced by the cut-level 5 range next season.';
  for (const p of out) if (p.productName === 'Packaging tape 48mm') p.changeReason = 'Adhesion failures on batch returns; blocked pending supplier review.';
  // Released-to lists
  const byId = new Map<number, string[]>();
  for (const p of out) byId.set(p.productId!, [...(byId.get(p.productId!) ?? []), p.company]);
  for (const p of out) p.releasedTo = byId.get(p.productId!)!;
  return out;
}

function build(x: Sample, i: number, code: string, gtin: string, company: string, today: Date): ReleasedProduct {
  const c = companyFacts(company);
  const d = blankProduct(company, today, 'AE01');
  const service = x.cat === 'SRV';
  const cat = ITEM_CATEGORY_MAP.get(x.cat)!;
  const status: Lifecycle = x.status ?? 'Active';
  const created = addDays(today, -(420 - i * 11));
  Object.assign(d, {
    productId: 101 + i, productCode: code, productName: x.name, searchName: x.name.slice(0, 40), longDescription: x.desc,
    productType: service ? 'Service' : 'Item', itemCategoryCode: x.cat,
    brandId: x.brand ? id(BRANDS, x.brand) : null, manufacturerId: x.mfr ? id(PARTIES, x.mfr) : null, mfrPartNo: x.part, primaryGtin: gtin,
    legacyCode: service ? '' : `OLD-${String(4000 + i * 13)}`,
    categoryId: id(CATEGORIES, x.leaf), procCategoryId: id(PROC_CATEGORIES, x.proc), salesCategoryId: id(SALES_CATEGORIES, x.sales),
    attributes: { ...x.attrs }, hsCode: x.hs, originCountry: x.origin, tags: x.tags,
    baseUom: x.uom, purchaseUom: x.purchUom?.[0] ?? x.uom, salesUom: x.uom,
    isStocked: !service, isPurchasable: !service, isSellable: cat.sellable,
    postingGroupId: id(POSTING_GROUPS, cat.postingGroup), costGroupId: id(COST_GROUPS, x.make ? 'CG-OH-ASM' : 'CG-MAT'),
    profitCenterId: id(PROFIT_CENTERS, x.make ? 'PC-400' : cat.sellable ? 'PC-100' : 'PC-300'),
    lifecycleStatus: status, versionNo: status === 'Draft' ? 1 : status === 'In Review' ? 1 : 2 + (i % 3),
    statusEffDate: iso(addDays(created, 14)), effFrom: iso(created),
    createdBy: 'Admin', createdAt: created.toISOString(), modifiedBy: i % 2 ? 'Super Admin' : 'Admin', modifiedAt: addDays(today, -(i % 9) - 1).toISOString(),
    firstTransactionAt: ['Draft', 'In Review'].includes(status) ? '' : addDays(created, 21).toISOString(),
    submittedBy: status === 'In Review' ? 'u-admin' : '',
  } satisfies Partial<ReleasedProduct>);
  if (!service) {
    Object.assign(d, {
      netWeight: x.net, grossWeight: x.gross, length: x.dims[0], width: x.dims[1], height: x.dims[2],
      storageDimGroupId: id(STORAGE_DIM_GROUPS, x.make || cat.sellable ? 'SWL' : 'SW'),
      primaryVendorId: id(VENDORS, x.vendor), buyerGroupId: id(BUYER_GROUPS, x.cat === 'PKG' ? 'BG-PACK' : x.cat === 'RM' ? 'BG-RAW' : x.leaf.startsWith('C-ELE') ? 'BG-ELEC' : 'BG-MRO'),
      stdPurchPrice: x.cost, purchCurrency: c.currency, purchMoq: x.purchUom ? 1 : 0, purchMultiple: 1, tolOver: x.cat === 'RM' ? 5 : 2, tolUnder: x.cat === 'RM' ? 5 : 0,
    } satisfies Partial<ReleasedProduct>);
    const vendor = VENDORS.find((v) => v.code === x.vendor)!;
    d.vendors = [{ id: `av-${i}-1`, vendorId: vendor.id, vendorItem: x.part, leadTime: vendor.attrs?.['country'] === c.country ? 7 : 35, moq: x.purchUom ? x.purchUom[1] : 1,
      price: x.cost, ccy: c.currency, validFrom: iso(addDays(today, -365)), validTo: iso(addDays(today, 365)), priority: 1 }];
    if (x.purchUom) d.uomConv.push({ id: `cv-${x.purchUom[0]}`, fromUom: x.purchUom[0], toUom: x.uom, factor: x.purchUom[1] });
    if (x.pack) {
      d.packLevels = x.pack.map(([level, uom, qty], k) => ({ id: `pk-${k}`, level, uom, qty, gtin: k === 0 ? '' : withCheckDigit(`629100${String(3000 + i * 7 + k).padStart(6, '0')}`), length: null, width: null, height: null }));
      for (const [, uom, qty] of x.pack) if (uom !== x.uom && !d.uomConv.some((u) => u.fromUom === uom)) d.uomConv.push({ id: `cv-${uom}`, fromUom: uom, toUom: x.uom, factor: qty });
    }
  } else {
    d.isStocked = false; d.matchPolicy = '2-way';
  }
  if (d.isSellable) {
    d.baseSalesPrice = x.price; d.salesTaxGroupId = TAX_GROUPS[0].id; d.priceGroupId = id(PRICE_GROUPS, x.make ? 'PG-PROJECT' : 'PG-TRADE');
    d.discountGroupId = id(DISCOUNT_GROUPS, 'DG-VOLUME');
    d.salesText = x.desc;
  }
  d.certs = x.leaf.startsWith('C-ELE') ? [{ id: `ct-${i}`, certType: 'ESMA', certNo: `ESMA-${20250 + i * 3}`, issuer: 'Ministry of Industry and Advanced Technology', validFrom: '2025-03-01', expiry: '2028-02-28', docId: '' }] : [];
  // Sites
  const planners = PLANNERS.map((p) => p.id);
  leafSite(company).forEach((sid, k) => {
    const s = d.sites[sid];
    const whs = WAREHOUSES.filter((w) => Number(w.attrs?.['site']) === Number(sid) && !w.attrs?.['quarantine']);
    const wh = whs[x.cat === 'RM' || x.cat === 'PKG' ? 0 : whs.length - 1];
    const loc = LOCATIONS.find((l) => Number(l.attrs?.['warehouse']) === wh?.id);
    Object.assign(s, {
      abcClass: service ? '' : x.cost > 500 ? 'A' : x.cost > 40 ? 'B' : 'C',
      defaultWhId: service ? null : wh?.id ?? null, defaultLocId: service ? null : loc?.id ?? null,
      cycleCountClass: x.cost > 500 ? 'A (monthly)' : x.cost > 40 ? 'B (quarterly)' : 'C (yearly)',
      qcOnReceipt: x.cat === 'RM' || x.cat === 'SPARE', atpRuleId: ATP_RULES[x.make ? 1 : 0].id,
      supplyType: x.make ? (k === 0 ? 'Make' : 'Transfer') : 'Buy', mfgType: x.cat === 'KIT' ? 'Assembly' : 'Discrete',
      planningMethod: service ? 'None' : x.make ? 'MRP' : x.cost > 500 ? 'Min-Max' : 'Reorder Point', plannerId: service ? null : planners[(i + k) % planners.length],
      safetyStock: service ? 0 : Math.max(1, Math.round(200 / Math.max(x.cost, 1))), reorderPoint: service ? null : Math.max(2, Math.round(800 / Math.max(x.cost, 1))),
      maxQty: service ? null : Math.max(4, Math.round(2400 / Math.max(x.cost, 1))),
      purchLeadDays: service ? null : 14, avgCost: service ? null : Math.round(x.cost * (0.97 + (i % 5) * 0.015) * 100) / 100,
      lastPurchCost: service || x.make ? null : x.cost, costingLotSize: 1,
    } satisfies Partial<typeof s>);
    if (x.make && k === 0) Object.assign(s, { defaultBomId: BOM_IDS(x.make.bom), defaultRouteId: id(ROUTES, x.make.route), prodLeadDays: x.make.lead,
      prodSchedulerId: id(SCHEDULERS, x.cat === 'KIT' ? 'POOL-PACK' : 'POOL-ASM'), flushPrinciple: 'Finish' });
    if (x.make && k > 0) s.planningMethod = 'Reorder Point';
  });
  if (!sitesOf(company).length) d.sites = {};
  x.extra?.(d);
  if (d.valuationMethod === 'Standard') for (const s of Object.values(d.sites)) s.standardCost = x.cost;
  // Variants: numbers and names from the rule
  const order = ['Size', 'Color', 'Style', 'Config', 'Version'] as VariantDimension[];
  for (const v of d.variants) { v.variantCode = variantCode(code, v.dims, order.filter((o) => v.dims[o])); v.variantName = variantName(d.variantNameRule, d.productName, v.dims); }
  normalize(d);
  return d;
}
