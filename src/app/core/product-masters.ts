/**
 * Master data behind the Released Products lookups. Plain TypeScript, shared by the app and the API.
 *
 * Each list has fixed numeric ids so lookups mean the same thing in the browser (demo mode) and in
 * the database, where these rows are seeded into `lookup`, `uom` and `item_category`. With real
 * master-data pages, load these lists from the API instead.
 */
import { LEGAL_ENTITIES } from './registry';

export interface Lookup {
  id: number;
  code: string;
  name: string;
  /** Parent row in a hierarchy (category trees). */
  parent?: number;
  /** Extra facts used by rules, e.g. a vendor's country, a warehouse's site, a BOM's status. */
  attrs?: Record<string, string | number | boolean>;
}

export type ListName =
  | 'brand' | 'party' | 'vendor' | 'category' | 'procCategory' | 'salesCategory' | 'attributeSet' | 'hs' | 'dg'
  | 'site' | 'warehouse' | 'location' | 'storageDimGroup' | 'variantDimGroup' | 'configModel' | 'numberSeq' | 'buyerGroup'
  | 'taxGroup' | 'priceGroup' | 'discountGroup' | 'atpRule' | 'bom' | 'route' | 'scheduler' | 'postingGroup' | 'costGroup'
  | 'profitCenter' | 'planner';

/** Lists get id ranges so every id is unique across the lookup table: brand 1001+, party 2001+ ... */
const LIST_BASE: Record<ListName, number> = {
  brand: 1000, party: 2000, vendor: 3000, category: 4000, procCategory: 5000, salesCategory: 6000, attributeSet: 7000, hs: 8000,
  dg: 9000, site: 10000, warehouse: 11000, location: 12000, storageDimGroup: 13000, variantDimGroup: 14000, configModel: 15000,
  numberSeq: 16000, buyerGroup: 17000, taxGroup: 18000, priceGroup: 19000, discountGroup: 20000, atpRule: 21000, bom: 22000,
  route: 23000, scheduler: 24000, postingGroup: 25000, costGroup: 26000, profitCenter: 27000, planner: 28000,
};
type Raw = [code: string, name: string, attrs?: Lookup['attrs'], parentCode?: string];
function build(list: ListName, rows: Raw[]): Lookup[] {
  const out: Lookup[] = rows.map(([code, name, attrs], i) => ({ id: LIST_BASE[list] + i + 1, code, name, ...(attrs ? { attrs } : {}) }));
  rows.forEach(([, , , parentCode], i) => { if (parentCode) out[i].parent = out.find((x) => x.code === parentCode)!.id; });
  return out;
}

/* ---------------- Units of measure ---------------- */
export type UomClass = 'count' | 'weight' | 'length' | 'volume' | 'time';
export interface Uom { code: string; name: string; cls: UomClass; /** Size in the class's base unit (KG, M, M3, EA, H). */ toBase: number }
export const UOMS: Uom[] = [
  { code: 'EA', name: 'Each', cls: 'count', toBase: 1 }, { code: 'PCS', name: 'Pieces', cls: 'count', toBase: 1 },
  { code: 'PR', name: 'Pair', cls: 'count', toBase: 2 }, { code: 'SET', name: 'Set', cls: 'count', toBase: 1 },
  { code: 'BOX', name: 'Box', cls: 'count', toBase: 1 }, { code: 'CTN', name: 'Carton', cls: 'count', toBase: 1 },
  { code: 'ROLL', name: 'Roll', cls: 'count', toBase: 1 }, { code: 'PAL', name: 'Pallet', cls: 'count', toBase: 1 },
  { code: 'KG', name: 'Kilogram', cls: 'weight', toBase: 1 }, { code: 'G', name: 'Gram', cls: 'weight', toBase: 0.001 },
  { code: 'T', name: 'Tonne', cls: 'weight', toBase: 1000 }, { code: 'LB', name: 'Pound', cls: 'weight', toBase: 0.45359237 },
  { code: 'M', name: 'Metre', cls: 'length', toBase: 1 }, { code: 'CM', name: 'Centimetre', cls: 'length', toBase: 0.01 },
  { code: 'MM', name: 'Millimetre', cls: 'length', toBase: 0.001 }, { code: 'IN', name: 'Inch', cls: 'length', toBase: 0.0254 },
  { code: 'M3', name: 'Cubic metre', cls: 'volume', toBase: 1 }, { code: 'L', name: 'Litre', cls: 'volume', toBase: 0.001 },
  { code: 'ML', name: 'Millilitre', cls: 'volume', toBase: 0.000001 }, { code: 'CM3', name: 'Cubic centimetre', cls: 'volume', toBase: 0.000001 },
  { code: 'H', name: 'Hour', cls: 'time', toBase: 1 },
];
export const UOM_MAP = new Map(UOMS.map((u) => [u.code, u]));
export const uomsOf = (cls: UomClass) => UOMS.filter((u) => u.cls === cls);

/* ---------------- Item categories ---------------- */
export interface ItemCategory {
  code: string; name: string;
  /** Product numbers in this category start with this prefix, e.g. FG-000013. */
  prefix: string;
  /** Default posting group (Inventory / COGS / Revenue accounts). */
  postingGroup: string;
  /** New products in this category are sellable by default. */
  sellable: boolean;
  /** Service categories create non-stock products. */
  service?: boolean;
}
export const ITEM_CATEGORIES: ItemCategory[] = [
  { code: 'RM', name: 'Raw materials', prefix: 'RM', postingGroup: 'PG-RM', sellable: false },
  { code: 'SFG', name: 'Semi-finished goods', prefix: 'SFG', postingGroup: 'PG-SFG', sellable: false },
  { code: 'FG', name: 'Finished goods', prefix: 'FG', postingGroup: 'PG-FG', sellable: true },
  { code: 'TRD', name: 'Trading goods', prefix: 'TRD', postingGroup: 'PG-TRD', sellable: true },
  { code: 'CONS', name: 'Consumables', prefix: 'CONS', postingGroup: 'PG-CONS', sellable: false },
  { code: 'SPARE', name: 'Spare parts', prefix: 'SPR', postingGroup: 'PG-SPARE', sellable: false },
  { code: 'PKG', name: 'Packaging', prefix: 'PKG', postingGroup: 'PG-PKG', sellable: false },
  { code: 'SRV', name: 'Services', prefix: 'SRV', postingGroup: 'PG-SRV', sellable: true, service: true },
  { code: 'KIT', name: 'Kits', prefix: 'KIT', postingGroup: 'PG-KIT', sellable: true },
];
export const ITEM_CATEGORY_MAP = new Map(ITEM_CATEGORIES.map((c) => [c.code, c]));

/* ---------------- Attribute templates ---------------- */
export interface AttributeDef { code: string; label: string; type: 'text' | 'number' | 'select'; unit?: string; options?: string[]; required?: boolean }
export const ATTRIBUTE_SETS = build('attributeSet', [
  ['AS-METAL', 'Metals'], ['AS-CABLE', 'Cables and wiring'], ['AS-LIGHT', 'Lighting'], ['AS-MECH', 'Mechanical components'],
  ['AS-PPE', 'Personal protective equipment'], ['AS-PACK', 'Packaging materials'], ['AS-CONS', 'Consumables'], ['AS-SRV', 'Services'],
  ['AS-ELEC', 'Electrical devices'],
]);
export const TEMPLATE_ATTRIBUTES: Record<string, AttributeDef[]> = {
  'AS-METAL': [
    { code: 'grade', label: 'Grade', type: 'select', options: ['B500B', 'S275', 'S355', '304', '316L'], required: true },
    { code: 'diameter', label: 'Diameter / thickness', type: 'number', unit: 'mm', required: true },
    { code: 'finish', label: 'Finish', type: 'select', options: ['Black', 'Galvanised', 'Brushed', '2B mill'] },
  ],
  'AS-CABLE': [
    { code: 'conductor', label: 'Conductor', type: 'select', options: ['Copper', 'Aluminium'], required: true },
    { code: 'section', label: 'Cross-section', type: 'number', unit: 'mm²', required: true },
    { code: 'voltage', label: 'Voltage rating', type: 'select', options: ['300/500 V', '450/750 V', '0.6/1 kV'], required: true },
    { code: 'insulation', label: 'Insulation', type: 'select', options: ['PVC', 'XLPE', 'LSZH'] },
  ],
  'AS-LIGHT': [
    { code: 'watts', label: 'Power', type: 'number', unit: 'W', required: true },
    { code: 'cct', label: 'Colour temperature', type: 'select', options: ['3000 K', '4000 K', '6500 K'], required: true },
    { code: 'ip', label: 'IP rating', type: 'select', options: ['IP20', 'IP44', 'IP65'] },
  ],
  'AS-MECH': [
    { code: 'model', label: 'Model', type: 'text', required: true },
    { code: 'material', label: 'Material', type: 'select', options: ['Cast iron', 'Carbon steel', 'Stainless steel', 'Brass', 'Composite'] },
    { code: 'power', label: 'Rated power', type: 'number', unit: 'kW' },
  ],
  'AS-PPE': [
    { code: 'standard', label: 'Standard', type: 'select', options: ['EN 397', 'EN 388', 'EN ISO 20471', 'ANSI Z89.1'], required: true },
    { code: 'size', label: 'Size', type: 'select', options: ['One size', 'S', 'M', 'L', 'XL'] },
    { code: 'colour', label: 'Colour', type: 'text' },
  ],
  'AS-PACK': [
    { code: 'material', label: 'Material', type: 'select', options: ['LLDPE', 'Corrugated board', 'BOPP', 'Paper'], required: true },
    { code: 'thickness', label: 'Thickness', type: 'number', unit: 'µm' },
  ],
  'AS-CONS': [
    { code: 'spec', label: 'Specification', type: 'text', required: true },
    { code: 'pack', label: 'Pack size', type: 'text' },
  ],
  'AS-SRV': [{ code: 'scope', label: 'Scope of service', type: 'text', required: true }],
  'AS-ELEC': [
    { code: 'rating', label: 'Rated current', type: 'number', unit: 'A', required: true },
    { code: 'poles', label: 'Poles', type: 'select', options: ['1P', '2P', '3P', '4P'], required: true },
    { code: 'standard', label: 'Standard', type: 'select', options: ['IEC 60898', 'IEC 60947', 'IEC 61439'] },
  ],
};
const asId = (code: string) => ATTRIBUTE_SETS.find((a) => a.code === code)!.id;

/* ---------------- Category hierarchies (leaf nodes carry the attribute template) ---------------- */
export const CATEGORIES = build('category', [
  ['C-ALL', 'All products'],
  ['C-RAW', 'Raw materials', undefined, 'C-ALL'], ['C-RAW-MET', 'Metals', { template: asId('AS-METAL') }, 'C-RAW'], ['C-RAW-POL', 'Polymers and pipes', { template: asId('AS-MECH') }, 'C-RAW'],
  ['C-ELE', 'Electrical', undefined, 'C-ALL'], ['C-ELE-CAB', 'Cables and wiring', { template: asId('AS-CABLE') }, 'C-ELE'],
  ['C-ELE-LGT', 'Lighting', { template: asId('AS-LIGHT') }, 'C-ELE'], ['C-ELE-SWG', 'Switchgear and panels', { template: asId('AS-ELEC') }, 'C-ELE'],
  ['C-MEC', 'Mechanical', undefined, 'C-ALL'], ['C-MEC-BRG', 'Bearings and transmission', { template: asId('AS-MECH') }, 'C-MEC'],
  ['C-MEC-PMP', 'Pumps, motors and valves', { template: asId('AS-MECH') }, 'C-MEC'], ['C-MEC-FLT', 'Filters', { template: asId('AS-CONS') }, 'C-MEC'],
  ['C-PKG', 'Packaging', undefined, 'C-ALL'], ['C-PKG-FLM', 'Films and tapes', { template: asId('AS-PACK') }, 'C-PKG'], ['C-PKG-BOX', 'Boxes and cartons', { template: asId('AS-PACK') }, 'C-PKG'],
  ['C-PPE', 'Safety and PPE', undefined, 'C-ALL'], ['C-PPE-HEAD', 'Head protection', { template: asId('AS-PPE') }, 'C-PPE'],
  ['C-PPE-HAND', 'Hand protection', { template: asId('AS-PPE') }, 'C-PPE'], ['C-PPE-WEAR', 'Workwear', { template: asId('AS-PPE') }, 'C-PPE'],
  ['C-CON', 'Consumables', undefined, 'C-ALL'], ['C-CON-LUB', 'Lubricants and chemicals', { template: asId('AS-CONS') }, 'C-CON'], ['C-CON-PAP', 'Paper and labels', { template: asId('AS-CONS') }, 'C-CON'],
  ['C-SRV', 'Services', undefined, 'C-ALL'], ['C-SRV-INS', 'Installation and commissioning', { template: asId('AS-SRV') }, 'C-SRV'],
]);
export const PROC_CATEGORIES = build('procCategory', [
  ['PRC-ALL', 'All spend'],
  ['PRC-DIR', 'Direct materials', undefined, 'PRC-ALL'], ['PRC-DIR-RAW', 'Metals and raw materials', undefined, 'PRC-DIR'], ['PRC-DIR-CMP', 'Components', undefined, 'PRC-DIR'],
  ['PRC-IND', 'Indirect', undefined, 'PRC-ALL'], ['PRC-IND-MRO', 'Maintenance, repair and operations', undefined, 'PRC-IND'],
  ['PRC-IND-PKG', 'Packaging supplies', undefined, 'PRC-IND'], ['PRC-IND-PPE', 'Safety supplies', undefined, 'PRC-IND'], ['PRC-SRV', 'Services', undefined, 'PRC-ALL'],
]);
export const SALES_CATEGORIES = build('salesCategory', [
  ['SLS-ALL', 'All sales'],
  ['SLS-IND', 'Industrial', undefined, 'SLS-ALL'], ['SLS-IND-CON', 'Construction', undefined, 'SLS-IND'], ['SLS-IND-UTL', 'Utilities and energy', undefined, 'SLS-IND'],
  ['SLS-IND-MFG', 'Manufacturing', undefined, 'SLS-IND'],
  ['SLS-RET', 'Retail', undefined, 'SLS-ALL'], ['SLS-RET-HW', 'Hardware stores', undefined, 'SLS-RET'], ['SLS-RET-ONL', 'Online', undefined, 'SLS-RET'],
  ['SLS-SRV', 'Services', undefined, 'SLS-ALL'],
]);

/* ---------------- Parties ---------------- */
export const BRANDS = build('brand', [
  ['BR-GULF', 'Gulfline'], ['BR-FALCON', 'Falcon Pro'], ['BR-DUNE', 'Dune Industrial'], ['BR-CORAL', 'Coral Electric'],
  ['BR-SHIELD', 'ShieldWorks'], ['BR-INF', 'Infinity Basics'],
]);
export const PARTIES = build('party', [
  ['MFR-EST', 'Emirates Steelworks', { country: 'AE' }], ['MFR-NOOR', 'Al Noor Cables', { country: 'AE' }], ['MFR-APC', 'Arabian Pipes Company', { country: 'SA' }],
  ['MFR-BLI', 'Bright Lighting Industries', { country: 'CN' }], ['MFR-HYD', 'HydroTech Pumps', { country: 'IT' }], ['MFR-PBL', 'Precision Bearings', { country: 'DE' }],
  ['MFR-GSP', 'Guardian Safety Products', { country: 'IN' }], ['MFR-PRI', 'PackRight Industries', { country: 'AE' }], ['MFR-GLU', 'Gulf Lubricants', { country: 'AE' }],
  ['MFR-FCV', 'FlowControl Valves', { country: 'DE' }], ['MFR-SWC', 'SwitchCore Electrical', { country: 'TR' }], ['MFR-SIS', 'SIS Manufacturing', { country: 'AE' }],
]);
export const VENDORS = build('vendor', [
  ['V-1001', 'Emirates Steel Trading', { country: 'AE', currency: 'AED' }], ['V-1002', 'Al Noor Cables Trading', { country: 'AE', currency: 'AED' }],
  ['V-1003', 'Arabian Pipes Company', { country: 'SA', currency: 'SAR' }], ['V-1004', 'Bright Lighting Export', { country: 'CN', currency: 'USD' }],
  ['V-1005', 'HydroTech Pumps', { country: 'IT', currency: 'EUR' }], ['V-1006', 'Precision Bearings', { country: 'DE', currency: 'EUR' }],
  ['V-1007', 'Guardian Safety Products', { country: 'IN', currency: 'USD' }], ['V-1008', 'PackRight Industries', { country: 'AE', currency: 'AED' }],
  ['V-1009', 'Gulf Lubricants', { country: 'AE', currency: 'AED' }], ['V-1010', 'Coastal Industrial Supplies', { country: 'AE', currency: 'AED' }],
  ['V-1011', 'SwitchCore Electrical', { country: 'TR', currency: 'USD' }], ['V-1012', 'FlowControl Valves', { country: 'DE', currency: 'EUR' }],
]);

/* ---------------- Trade ---------------- */
export const HS_CODES = build('hs', [
  ['72142000', 'Bars and rods of iron or non-alloy steel, with deformations'], ['85444990', 'Other electric conductors, ≤ 1 000 V'],
  ['39172300', 'Rigid tubes, pipes and hoses of PVC'], ['94054200', 'Luminaires designed for use solely with LED light sources'],
  ['84137000', 'Other centrifugal pumps'], ['84821000', 'Ball bearings'], ['65061000', 'Safety headgear'],
  ['61161000', 'Gloves impregnated, coated or covered with plastics or rubber'], ['39201000', 'Plates, sheets, film of polymers of ethylene'],
  ['48191000', 'Cartons, boxes and cases of corrugated paper'], ['27101981', 'Lubricating oils'], ['84818090', 'Other taps, cocks and valves'],
  ['84213100', 'Intake air filters for internal combustion engines'], ['85362000', 'Automatic circuit breakers ≤ 1 000 V'],
  ['48114100', 'Self-adhesive paper and paperboard'], ['39191000', 'Self-adhesive plastic tape in rolls ≤ 20 cm'],
  ['85015200', 'AC motors, multi-phase, 750 W to 75 kW'], ['72193400', 'Flat-rolled stainless steel, 0.5 mm to 3 mm'],
  ['62113300', 'Workwear of man-made fibres'], ['85371000', 'Boards and panels for electric control ≤ 1 000 V'],
]);
export const COUNTRIES: [string, string][] = [
  ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'], ['OM', 'Oman'], ['QA', 'Qatar'], ['BH', 'Bahrain'], ['KW', 'Kuwait'],
  ['CN', 'China'], ['IN', 'India'], ['DE', 'Germany'], ['IT', 'Italy'], ['TR', 'Türkiye'], ['US', 'United States'], ['JP', 'Japan'],
  ['KR', 'South Korea'], ['GB', 'United Kingdom'],
];
export const COUNTRY_NAME = new Map(COUNTRIES);
export const DG_CODES = build('dg', [
  ['UN1263', 'Paint, class 3'], ['UN1993', 'Flammable liquid, n.o.s., class 3'], ['UN3082', 'Environmentally hazardous substance, liquid, class 9'],
  ['UN1950', 'Aerosols, class 2.1'], ['UN2794', 'Batteries, wet, filled with acid, class 8'],
]);
export const CURRENCIES = ['AED', 'SAR', 'OMR', 'QAR', 'BHD', 'KWD', 'USD', 'EUR'];

/* ---------------- Companies, sites, warehouses, locations ---------------- */
export interface CompanyFacts { code: string; name: string; country: string; currency: string; vatRate: number; /** Engineering change management: revisions required. */ ecm: boolean }
const ISO2: Record<string, string> = { 'United Arab Emirates': 'AE', 'Saudi Arabia': 'SA', Oman: 'OM', Qatar: 'QA', Bahrain: 'BH', Kuwait: 'KW' };
const VAT: Record<string, number> = { AE: 5, SA: 15, OM: 5, QA: 0, BH: 10, KW: 0 };
export const COMPANIES: CompanyFacts[] = LEGAL_ENTITIES.map(([code, name, country, currency]) => ({
  code, name, country: ISO2[country] ?? 'AE', currency, vatRate: VAT[ISO2[country] ?? 'AE'] ?? 5, ecm: code === 'AE01' || code === 'AE02',
}));
export const COMPANY_MAP = new Map(COMPANIES.map((c) => [c.code, c]));
export const companyFacts = (code: string): CompanyFacts => COMPANY_MAP.get(code) ?? { code, name: code, country: 'AE', currency: 'AED', vatRate: 5, ecm: false };

export const SITES = build('site', [
  ['FJR', 'Fujairah plant', { company: 'AE01' }], ['DXB', 'Jebel Ali distribution centre', { company: 'AE01' }],
  ['JAF', 'Jebel Ali free zone works', { company: 'AE02' }], ['RUH', 'Riyadh warehouse', { company: 'SA01' }],
  ['SOH', 'Sohar site', { company: 'OM01' }], ['DOH', 'Doha warehouse', { company: 'QA01' }], ['BAH', 'Sitra site', { company: 'BH01' }],
]);
const siteId = (code: string) => SITES.find((s) => s.code === code)!.id;
export const sitesOf = (company: string) => SITES.filter((s) => s.attrs?.['company'] === company);
export const WAREHOUSES = build('warehouse', [
  ['FJR-RM', 'Fujairah raw materials', { site: siteId('FJR') }], ['FJR-FG', 'Fujairah finished goods', { site: siteId('FJR') }],
  ['FJR-QA', 'Fujairah quarantine', { site: siteId('FJR'), quarantine: true }],
  ['DXB-MAIN', 'Jebel Ali main', { site: siteId('DXB') }], ['DXB-QA', 'Jebel Ali quarantine', { site: siteId('DXB'), quarantine: true }],
  ['JAF-MAIN', 'Free zone main', { site: siteId('JAF') }], ['RUH-MAIN', 'Riyadh main', { site: siteId('RUH') }],
  ['SOH-MAIN', 'Sohar main', { site: siteId('SOH') }], ['DOH-MAIN', 'Doha main', { site: siteId('DOH') }], ['BAH-MAIN', 'Sitra main', { site: siteId('BAH') }],
]);
const whId = (code: string) => WAREHOUSES.find((w) => w.code === code)!.id;
export const LOCATIONS = build('location', [
  ...['A-01-01', 'A-01-02', 'A-02-01', 'BULK-01'].map((l): Raw => [`FJR-RM/${l}`, l, { warehouse: whId('FJR-RM') }]),
  ...['B-01-01', 'B-01-02', 'B-02-01', 'DOCK-OUT'].map((l): Raw => [`FJR-FG/${l}`, l, { warehouse: whId('FJR-FG') }]),
  ...['Q-01'].map((l): Raw => [`FJR-QA/${l}`, l, { warehouse: whId('FJR-QA') }]),
  ...['R-01-01', 'R-01-02', 'R-02-01', 'PICK-01'].map((l): Raw => [`DXB-MAIN/${l}`, l, { warehouse: whId('DXB-MAIN') }]),
  ...['Q-01'].map((l): Raw => [`DXB-QA/${l}`, l, { warehouse: whId('DXB-QA') }]),
  ...['A-01', 'A-02'].map((l): Raw => [`JAF-MAIN/${l}`, l, { warehouse: whId('JAF-MAIN') }]),
  ...['A-01', 'A-02'].map((l): Raw => [`RUH-MAIN/${l}`, l, { warehouse: whId('RUH-MAIN') }]),
  ...['A-01'].map((l): Raw => [`SOH-MAIN/${l}`, l, { warehouse: whId('SOH-MAIN') }]),
  ...['A-01'].map((l): Raw => [`DOH-MAIN/${l}`, l, { warehouse: whId('DOH-MAIN') }]),
  ...['A-01'].map((l): Raw => [`BAH-MAIN/${l}`, l, { warehouse: whId('BAH-MAIN') }]),
]);

/* ---------------- Inventory, variants, planning ---------------- */
export const STORAGE_DIM_GROUPS = build('storageDimGroup', [
  ['SW', 'Site-WH'], ['SWL', 'Site-WH-Location'], ['SWLP', 'Site-WH-Location + License plate'],
]);
/** Variant dimension groups: which dimensions a product master varies by. */
export const VARIANT_DIM_GROUPS = build('variantDimGroup', [
  ['SIZE', 'Size', { dims: 'Size' }], ['COLOR', 'Color', { dims: 'Color' }], ['SIZE-COLOR', 'Size and Color', { dims: 'Size,Color' }],
  ['SIZE-COLOR-STYLE', 'Size, Color and Style', { dims: 'Size,Color,Style' }], ['CONFIG', 'Config', { dims: 'Config' }],
  ['CONFIG-VERSION', 'Config and Version', { dims: 'Config,Version' }], ['VERSION', 'Version', { dims: 'Version' }],
]);
export const VARIANT_DIMENSIONS = ['Size', 'Color', 'Style', 'Config', 'Version'] as const;
export type VariantDimension = typeof VARIANT_DIMENSIONS[number];
/** Values offered per dimension, with the short code used in variant numbers. */
export const DIMENSION_VALUES: Record<VariantDimension, [code: string, name: string][]> = {
  Size: [['XS', 'XS'], ['S', 'S'], ['M', 'M'], ['L', 'L'], ['XL', 'XL'], ['XXL', 'XXL']],
  Color: [['BLK', 'Black'], ['WHT', 'White'], ['NVY', 'Navy'], ['YEL', 'Hi-vis yellow'], ['ORG', 'Hi-vis orange'], ['RED', 'Red']],
  Style: [['STD', 'Standard'], ['SLM', 'Slim'], ['LNG', 'Long']],
  Config: [['C1', 'Base'], ['C2', 'With control panel'], ['C3', 'Stainless execution']],
  Version: [['V1', 'V1'], ['V2', 'V2'], ['V3', 'V3']],
};
export const dimsOfGroup = (groupId: number | null): VariantDimension[] =>
  String(VARIANT_DIM_GROUPS.find((g) => g.id === groupId)?.attrs?.['dims'] ?? '').split(',').filter(Boolean) as VariantDimension[];

export const CONFIG_MODELS = build('configModel', [['CM-PUMP', 'Pump configurator'], ['CM-PANEL', 'Control panel builder']]);
export const NUMBER_SEQS = build('numberSeq', [['SEQ-BATCH', 'Batch: BAT-YY-#####'], ['SEQ-LOT', 'Lot: LOT-######'], ['SEQ-HEAT', 'Heat number: HT-#####']]);
export const BUYER_GROUPS = build('buyerGroup', [
  ['BG-RAW', 'Raw materials buyers'], ['BG-ELEC', 'Electrical buyers'], ['BG-MRO', 'MRO buyers'], ['BG-PACK', 'Packaging buyers'], ['BG-SRV', 'Services buyers'],
]);
/** Tax groups: the rate follows the company's country (UAE 5%, KSA 15% ...). */
export const TAX_GROUPS = build('taxGroup', [['VAT-STD', 'Standard', { kind: 'standard' }], ['VAT-ZERO', 'Zero-rated', { kind: 'zero' }], ['VAT-EXM', 'Exempt', { kind: 'exempt' }]]);
export const PRICE_GROUPS = build('priceGroup', [['PG-RETAIL', 'Retail price list'], ['PG-TRADE', 'Trade price list'], ['PG-PROJECT', 'Project price list'], ['PG-EXPORT', 'Export price list']]);
export const DISCOUNT_GROUPS = build('discountGroup', [['DG-NONE', 'No discount'], ['DG-VOLUME', 'Volume discount'], ['DG-CONTRACT', 'Contract discount']]);
export const ATP_RULES = build('atpRule', [['ATP', 'ATP'], ['ATP-MARGIN', 'ATP + issue margin'], ['NONE', 'None']]);
export const BOMS = build('bom', [
  ['BOM-000101', 'Hydraulic pump HP-200 rev B', { status: 'Approved' }], ['BOM-000102', 'Gear motor 1.5kW rev A', { status: 'Approved' }],
  ['BOM-000103', 'Control panel CP-100 rev C', { status: 'Approved' }], ['BOM-000104', 'Control panel CP-100 rev D', { status: 'Draft' }],
  ['BOM-000105', 'First-aid kit standard', { status: 'Approved' }], ['BOM-000106', 'Hi-vis work vest', { status: 'Approved' }],
]);
export const ROUTES = build('route', [
  ['RT-000201', 'Pump assembly and test'], ['RT-000202', 'Motor assembly'], ['RT-000203', 'Panel build and FAT'], ['RT-000204', 'Kit packing'], ['RT-000205', 'Cut, sew and print'],
]);
export const SCHEDULERS = build('scheduler', [['POOL-ASM', 'Assembly pool'], ['POOL-MAC', 'Machining pool'], ['POOL-PRC', 'Process pool'], ['POOL-PACK', 'Packing pool']]);
export const POSTING_GROUPS = build('postingGroup', ITEM_CATEGORIES.map((c): Raw => [c.postingGroup, c.name]));
export const COST_GROUPS = build('costGroup', [['CG-MAT', 'Material'], ['CG-LAB', 'Labour'], ['CG-OH-MAC', 'Overhead: machining'], ['CG-OH-ASM', 'Overhead: assembly'], ['CG-SUB', 'Subcontracting']]);
export const PROFIT_CENTERS = build('profitCenter', [['PC-100', 'Industrial supply'], ['PC-200', 'Retail'], ['PC-300', 'Projects'], ['PC-400', 'Manufacturing']]);
export const PLANNERS = build('planner', [['PL-AH', 'Aisha Hamdan'], ['PL-RK', 'Rahul Kapoor'], ['PL-OS', 'Omar Saeed'], ['PL-LF', 'Lina Farouk']]);

export const LISTS: Record<ListName, Lookup[]> = {
  brand: BRANDS, party: PARTIES, vendor: VENDORS, category: CATEGORIES, procCategory: PROC_CATEGORIES, salesCategory: SALES_CATEGORIES,
  attributeSet: ATTRIBUTE_SETS, hs: HS_CODES, dg: DG_CODES, site: SITES, warehouse: WAREHOUSES, location: LOCATIONS,
  storageDimGroup: STORAGE_DIM_GROUPS, variantDimGroup: VARIANT_DIM_GROUPS, configModel: CONFIG_MODELS, numberSeq: NUMBER_SEQS,
  buyerGroup: BUYER_GROUPS, taxGroup: TAX_GROUPS, priceGroup: PRICE_GROUPS, discountGroup: DISCOUNT_GROUPS, atpRule: ATP_RULES,
  bom: BOMS, route: ROUTES, scheduler: SCHEDULERS, postingGroup: POSTING_GROUPS, costGroup: COST_GROUPS, profitCenter: PROFIT_CENTERS, planner: PLANNERS,
};
const BY_ID = new Map<number, Lookup & { list: ListName }>();
for (const [list, rows] of Object.entries(LISTS) as [ListName, Lookup[]][]) for (const r of rows) BY_ID.set(r.id, { ...r, list });
/** A lookup row by id, with the list it belongs to. */
export const lookup = (id: number | null | undefined) => (id == null ? undefined : BY_ID.get(id));
export const lookupId = (list: ListName, code: string): number => {
  const r = LISTS[list].find((x) => x.code === code);
  if (!r) throw new Error(`No ${list} with code ${code}`);
  return r.id;
};
/** Leaf nodes of a hierarchy, with their path for display ("Electrical › Lighting"). */
export function leaves(list: 'category' | 'procCategory' | 'salesCategory'): { id: number; path: string; name: string; group: string }[] {
  const rows = LISTS[list];
  const parents = new Set(rows.map((r) => r.parent).filter((x): x is number => x != null));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.filter((r) => !parents.has(r.id) && r.parent != null).map((r) => {
    const parent = byId.get(r.parent!)!;
    return { id: r.id, name: r.name, group: parent.name, path: `${parent.name} › ${r.name}` };
  });
}
/** Whether a category id is a leaf (no children). */
export const isLeaf = (list: 'category' | 'procCategory' | 'salesCategory', id: number | null) => id != null && leaves(list).some((l) => l.id === id);
