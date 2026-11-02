/**
 * Released Products rules, shared by the page and the API so both enforce the same thing:
 * which fields show, which are required, which are locked, validation, completeness and the lifecycle workflow.
 */
import {
  COUNTRY_NAME, CURRENCIES, DIMENSION_VALUES, ITEM_CATEGORY_MAP, TEMPLATE_ATTRIBUTES, UOM_MAP, type VariantDimension,
  companyFacts, dimsOfGroup, isLeaf, lookup, COMPANY_MAP, sitesOf, HS_CODES, DG_CODES,
} from './product-masters';
import {
  FIELDS, FIELD_MAP, type FieldDef, GRIDS, LIFECYCLE, type Lifecycle, type ReleasedProduct, SECTIONS, type SectionId, SITE_KEYS,
  type SiteData, VARIANT_STATUS, getVal, iso,
} from './product-data';

export interface ProductRef {
  productId: number | null; productCode: string; productName: string; manufacturerId: number | null; mfrPartNo: string; gtins: string[];
}
export interface RuleContext {
  today: Date;
  /** Other products, for the uniqueness checks (name warning, part number, GTINs). */
  others: ProductRef[];
  role?: 'admin' | 'superadmin';
  /** The stored product before this change (locks and change reason). Absent for a new product. */
  original?: ReleasedProduct | null;
}

/* ---------------- GS1 ---------------- */
/** GTIN-8/12/13/14 with a valid GS1 mod-10 check digit. */
export function gtinValid(v: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(v)) return false;
  const digits = v.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
/** Completes a GTIN body (7, 11, 12 or 13 digits) with its check digit. */
export function withCheckDigit(body: string): string {
  const digits = body.split('').map(Number).reverse();
  const sum = digits.reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0);
  return body + String((10 - (sum % 10)) % 10);
}

/* ---------------- Facts the rules use ---------------- */
const isService = (d: ReleasedProduct) => d.productType === 'Service';
const isMake = (s: SiteData) => s.supplyType === 'Make' || s.supplyType === 'Both';
const isBuy = (s: SiteData) => s.supplyType === 'Buy' || s.supplyType === 'Both';
/** Retail or finished goods need barcodes. */
export const isRetail = (d: ReleasedProduct) => d.itemCategoryCode === 'FG' || d.salesChannels.some((c) => c === 'POS' || c === 'B2C' || c === 'eCommerce');
/** Imported (main vendor abroad) or exported (Export channel): customs data required. */
export function isCrossBorder(d: ReleasedProduct): boolean {
  const home = companyFacts(d.company).country;
  const vendorCountry = String(lookup(d.primaryVendorId)?.attrs?.['country'] ?? home);
  return d.salesChannels.includes('Export') || (d.isPurchasable && vendorCountry !== home);
}
/** Temperature-controlled goods are treated as perishable. */
export const isPerishable = (d: ReleasedProduct) => d.tempMax != null;
const shippable = (d: ReleasedProduct) => !isService(d) && (d.isStocked || d.isSellable);
export const isReleased = (d: ReleasedProduct) => !['Draft', 'In Review'].includes(d.lifecycleStatus);
export const templateOf = (d: ReleasedProduct) => {
  const t = lookup(d.attributeSetId);
  return t ? TEMPLATE_ATTRIBUTES[t.code] ?? [] : [];
};
/** The attribute template follows the primary category. */
export function syncTemplate(d: ReleasedProduct) {
  const tpl = Number(lookup(d.categoryId)?.attrs?.['template'] ?? 0) || null;
  if (tpl !== d.attributeSetId) {
    d.attributeSetId = tpl;
    const keep = new Set(templateOf(d).map((a) => a.code));
    d.attributes = Object.fromEntries(Object.entries(d.attributes).filter(([k]) => keep.has(k)));
  }
}

/* ---------------- Visibility ---------------- */
const HIDDEN_FOR_SERVICE: SectionId[] = ['variants', 'inventory', 'manufacturing'];
const PHYSICAL = new Set(['isCatchWeight', 'secondaryUom', 'netWeight', 'grossWeight', 'weightUom', 'length', 'width', 'height', 'dimensionUom', 'volume', 'volumeUom', 'tempMin', 'tempMax']);

export function sectionShown(id: SectionId, d: ReleasedProduct): boolean {
  return !(isService(d) && HIDDEN_FOR_SERVICE.includes(id));
}

/** Whether a field shows, given the other values (site-level ones use that site). */
export function shown(key: string, d: ReleasedProduct, site: string): boolean {
  const f = FIELD_MAP.get(key);
  if (!f || f.kind === 'hidden' || !sectionShown(f.section, d)) return false;
  const s = d.sites[site];
  switch (key) {
    case 'abcClass': return !isService(d);
    case 'unNumber': return d.isHazardous;
    case 'secondaryUom': return !isService(d) && d.isCatchWeight;
    case 'configModelId': return d.isVariantMaster && d.variantTech === 'Rule-based';
    case 'batchSeqId': return d.isStocked && d.isBatchTracked;
    case 'returnDays': return d.isSellable && d.isReturnable;
    case 'defaultBomId': case 'defaultRouteId': case 'prodLeadDays': case 'prodSchedulerId': return !!s && isMake(s);
    case 'cobyRole': return !!s && s.mfgType === 'Process';
    case 'reorderPoint': return !!s && (s.planningMethod === 'Reorder Point' || s.planningMethod === 'Min-Max');
    case 'maxQty': return !!s && s.planningMethod === 'Min-Max';
    case 'plannerId': case 'safetyStock': case 'fixedOrderQty': return !!s && s.planningMethod !== 'None';
    case 'replacedById': return ['Phase-Out', 'Obsolete', 'Archived'].includes(d.lifecycleStatus) || d.replacedById != null;
    case 'firstTransactionAt': return !!d.firstTransactionAt;
  }
  if (PHYSICAL.has(key)) return !isService(d);
  if (f.section === 'variants' && key !== 'isVariantMaster') return d.isVariantMaster;
  if (f.section === 'inventory' && key !== 'isStocked') return d.isStocked;
  if (f.section === 'procurement' && key !== 'isPurchasable') return d.isPurchasable;
  if (f.section === 'sales' && key !== 'isSellable') return d.isSellable;
  return true;
}

export function gridShown(key: string, d: ReleasedProduct): boolean {
  const g = GRIDS.find((x) => x.key === key);
  if (!g || !sectionShown(g.section, d)) return false;
  switch (key) {
    case 'attributes': return templateOf(d).length > 0;
    case 'packLevels': return !isService(d);
    case 'dimValues': case 'variants': return d.isVariantMaster;
    case 'vendors': return d.isPurchasable;
  }
  return true;
}

/* ---------------- Required ---------------- */
export function required(key: string, d: ReleasedProduct, site: string): boolean {
  if (!shown(key, d, site)) return false;
  const s = d.sites[site];
  switch (key) {
    case 'productName': case 'productType': case 'productSubtype': case 'itemCategoryCode': case 'ownerCompanyId': case 'baseUom': case 'categoryId': case 'effFrom':
      return true;
    case 'manufacturerId': return !!d.mfrPartNo.trim();
    case 'primaryGtin': return isRetail(d) && !isService(d);
    case 'procCategoryId': return d.isPurchasable;
    case 'hsCode': return isCrossBorder(d) && !isService(d);
    case 'originCountry': return !!d.hsCode;
    case 'unNumber': return d.isHazardous;
    case 'secondaryUom': return d.isCatchWeight;
    case 'netWeight': case 'length': case 'width': case 'height': return d.isStocked;
    case 'grossWeight': return shippable(d);
    case 'variantTech': case 'variantDimGroupId': case 'variantNameRule': return d.isVariantMaster;
    case 'configModelId': return d.variantTech === 'Rule-based';
    case 'storageDimGroupId': return d.isStocked;
    case 'batchSeqId': return d.isBatchTracked;
    case 'shelfLifeDays': return d.isStocked && ((d.isBatchTracked && isPerishable(d)) || Object.values(d.sites).some((x) => x.pickingStrategy === 'FEFO'));
    case 'purchaseUom': case 'purchTaxGroupId': return d.isPurchasable;
    case 'purchCurrency': return d.isPurchasable && d.stdPurchPrice != null;
    case 'purchLeadDays': return !!s && s.planningMethod === 'MRP' && isBuy(s) && d.isPurchasable;
    case 'salesUom': case 'baseSalesPrice': case 'salesTaxGroupId': return d.isSellable;
    case 'defaultBomId': case 'defaultRouteId': return !!s && isMake(s);
    case 'prodLeadDays': return !!s && isMake(s) && s.planningMethod === 'MRP';
    case 'revision': return companyFacts(d.company).ecm && !isService(d);
    case 'standardCost': return d.valuationMethod === 'Standard';
    case 'planningMethod': return d.isStocked;
    case 'plannerId': return !!s && s.planningMethod !== 'None';
    case 'reorderPoint': return true;
    case 'maxQty': return true;
  }
  return false;
}

/* ---------------- Locks ---------------- */
/** Why a field can't be edited right now, or '' when it can. */
export function lockReason(key: string, d: ReleasedProduct, role: RuleContext['role']): string {
  const f = FIELD_MAP.get(key);
  if (!f) return '';
  if (['code', 'readonly', 'progress', 'status', 'datetime', 'hidden'].includes(f.kind)) return f.kind === 'status' ? 'Changed only through the workflow.' : 'Set by the system.';
  const moved = !!d.firstTransactionAt;
  switch (key) {
    case 'baseUom': case 'isBatchTracked': case 'serialControl': case 'valuationMethod':
      return moved ? 'Locked after the first stock transaction.' : '';
    case 'itemCategoryCode': return d.productId != null ? 'Fixed once the product number is assigned.' : '';
    case 'productType': return moved ? 'Locked after the first stock transaction.' : '';
    case 'productSubtype': return d.variants.length ? 'Remove the variants to change the subtype.' : '';
    case 'standardCost': return isReleased(d) ? 'Changes only through a cost roll-up once the product is released.' : '';
    case 'allowNegative': return role === 'superadmin' ? '' : 'Only a Super Admin can allow negative stock.';
    case 'revision': return isReleased(d) && companyFacts(d.company).ecm ? 'Changes through an engineering change order (ECO).' : '';
  }
  return '';
}
const LOCK_KEYS = ['productCode', 'baseUom', 'isBatchTracked', 'serialControl', 'valuationMethod', 'itemCategoryCode', 'productType', 'standardCost', 'revision', 'lifecycleStatus', 'versionNo', 'allowNegative'];

/* ---------------- Validation ---------------- */
export interface Problems { errors: Record<string, string>; warnings: Record<string, string> }
/** Error keys: a field key; a site field on another site is `key@siteId`; grid rows are `grid.index` (e.g. vendors.2). */
export const siteKey = (key: string, site: string, active: string) => (site === active ? key : `${key}@${site}`);

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const decimals = (n: number) => { const s = String(n); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const fmtNum = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

/** Checks a value against the column: length, number range and precision, and that list values exist. */
function checkValue(f: FieldDef, v: unknown, d: ReleasedProduct, ctx: RuleContext): string {
  if (isEmpty(v)) return '';
  if (['text', 'textarea', 'rich', 'gtin', 'tags', 'code'].includes(f.kind) && typeof v === 'string' && f.max && v.length > f.max) return `${f.label} can be at most ${f.max} characters.`;
  if (['int', 'decimal', 'currency', 'percent', 'calc'].includes(f.kind)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.label} must be a number.`;
    if (f.kind === 'int' && !Number.isInteger(v)) return `${f.label} must be a whole number.`;
    if (f.scale != null && decimals(v) > f.scale) return `${f.label} can have at most ${f.scale} decimal places.`;
    if (f.max != null && f.scale != null && Math.abs(v) >= 10 ** (f.max - f.scale)) return `${f.label} is too large.`;
    if (f.min != null && (f.minExclusive ? v <= f.min : v < f.min)) return f.minExclusive ? `${f.label} must be greater than ${fmtNum(f.min)}.` : `${f.label} can't be less than ${fmtNum(f.min)}.`;
    if (f.maxValue != null && v > f.maxValue) return `${f.label} can't be more than ${fmtNum(f.maxValue)}.`;
  }
  if (f.kind === 'select' && f.options && !f.options.includes(String(v))) return `Choose a valid ${f.label}.`;
  if (f.kind === 'chips' && Array.isArray(v) && v.some((x) => !f.options?.includes(x))) return `Choose valid ${f.label}.`;
  if (f.list === 'uom') {
    const u = UOM_MAP.get(String(v));
    if (!u) return `Choose a valid ${f.label}.`;
    if (f.uomClass && u.cls !== f.uomClass) return `${f.label} must be a ${f.uomClass} unit.`;
  } else if (f.list === 'itemCategory') { if (!ITEM_CATEGORY_MAP.has(String(v))) return `Choose a valid ${f.label}.`; }
  else if (f.list === 'company') { if (!COMPANY_MAP.has(String(v))) return `Choose a valid ${f.label}.`; }
  else if (f.list === 'country') { if (!COUNTRY_NAME.has(String(v))) return `Choose a valid ${f.label}.`; }
  else if (f.list === 'currency') { if (!CURRENCIES.includes(String(v))) return `Choose a valid ${f.label}.`; }
  else if (f.list === 'product') { if (!ctx.others.some((o) => o.productId === v)) return `${f.label} must be another existing product.`; }
  else if (f.list === 'hs' || f.list === 'dg') {
    const rows = f.list === 'hs' ? 'hs' : 'dg';
    if (!lookupByCode(rows, String(v))) return `Choose a valid ${f.label}.`;
  } else if (f.list) {
    if (typeof v !== 'number' || lookup(v)?.list !== f.list) return `Choose a valid ${f.label}.`;
  }
  return '';
}
const lookupByCode = (list: 'hs' | 'dg', code: string) => (list === 'hs' ? HS_CODES : DG_CODES).find((x) => x.code === code);

/** Needed to save at all, even as a draft. Everything else mandatory is needed before Submit. */
export const CORE_REQUIRED = new Set(['productName', 'productType', 'productSubtype', 'itemCategoryCode', 'ownerCompanyId', 'baseUom']);

const STATUS_RANK: Record<string, number> = { Active: 3, 'Phase-Out': 2, 'In Review': 1, Draft: 1, Blocked: 0, Obsolete: 0, Archived: 0 };

/** All problems with a product, for every site of its company. */
export function productProblems(d: ReleasedProduct, ctx: RuleContext, activeSite = ''): Problems {
  const e: Record<string, string> = {};
  const w: Record<string, string> = {};
  const sites = Object.keys(d.sites);
  const active = activeSite || sites[0] || '';
  const siteName = (id: string) => lookup(Number(id))?.code ?? id;
  const strict = d.lifecycleStatus !== 'Draft';

  // Field-level: required, format, range
  for (const f of FIELDS) {
    if (f.kind === 'hidden') continue;
    const forSites = SITE_KEYS.has(f.key) ? sites : [active];
    for (const site of forSites) {
      if (!shown(f.key, d, site)) continue;
      const v = getVal(d, f.key, site);
      const k = SITE_KEYS.has(f.key) ? siteKey(f.key, site, active) : f.key;
      const where = SITE_KEYS.has(f.key) && site !== active ? ` (site ${siteName(site)})` : '';
      if (required(f.key, d, site) && isEmpty(v) && !['readonly', 'progress', 'code'].includes(f.kind)) {
        // A draft can be saved incomplete (completeness gates Submit); once submitted, every mandatory field must stay filled.
        if (strict || CORE_REQUIRED.has(f.key)) e[k] = `${f.label} is required${where}.`;
        continue;
      }
      const bad = checkValue(f, v, d, ctx);
      if (bad) e[k] = bad.replace(/\.$/, `${where}.`);
    }
  }

  // 1. General
  if (d.productCode && !/^[A-Z0-9][A-Z0-9-_./]*$/.test(d.productCode)) e['productCode'] = 'Product numbers are uppercase with no spaces.';
  if (d.productCode && ctx.others.some((o) => o.productCode === d.productCode && o.productId !== d.productId)) e['productCode'] = `${d.productCode} is already used by another product.`;
  const cat = ITEM_CATEGORY_MAP.get(d.itemCategoryCode);
  if (cat?.service && d.productType !== 'Service') e['productType'] = 'Products in the Services category must be of type Service.';
  if (d.productName.trim()) {
    const dup = ctx.others.find((o) => o.productId !== d.productId && o.productName.trim().toLowerCase() === d.productName.trim().toLowerCase());
    if (dup) w['productName'] = `Another product has this name (${dup.productCode}). Check it isn't a duplicate.`;
  }
  if (d.mfrPartNo.trim() && d.manufacturerId != null) {
    const dup = ctx.others.find((o) => o.productId !== d.productId && o.manufacturerId === d.manufacturerId && o.mfrPartNo.trim().toLowerCase() === d.mfrPartNo.trim().toLowerCase());
    if (dup) e['mfrPartNo'] = `This manufacturer part number is already on ${dup.productCode}.`;
  }
  // GTINs: check digits and uniqueness across the product, its packs, its variants and other products
  const gtins: [string, string][] = [];
  if (d.primaryGtin) gtins.push(['primaryGtin', d.primaryGtin]);
  d.packLevels.forEach((p, i) => { if (p.gtin) gtins.push([`packLevels.${i}`, p.gtin]); });
  d.variants.forEach((v, i) => { if (v.variantGtin) gtins.push([`variants.${i}`, v.variantGtin]); });
  const seen = new Map<string, string>();
  for (const [k, g] of gtins) {
    if (!gtinValid(g)) { e[k] = e[k] ?? `${g} isn't a valid GTIN: use 8, 12, 13 or 14 digits with a correct GS1 check digit.`; continue; }
    if (seen.has(g)) { e[k] = e[k] ?? `GTIN ${g} is used twice on this product.`; continue; }
    seen.set(g, k);
    const other = ctx.others.find((o) => o.productId !== d.productId && o.gtins.includes(g));
    if (other) e[k] = e[k] ?? `GTIN ${g} already belongs to ${other.productCode}.`;
  }

  // 2. Classification
  if (d.categoryId != null && !isLeaf('category', d.categoryId)) e['categoryId'] = 'Choose a leaf category, not a group.';
  if (d.procCategoryId != null && !isLeaf('procCategory', d.procCategoryId)) e['procCategoryId'] = 'Choose a leaf category, not a group.';
  if (d.salesCategoryId != null && !isLeaf('salesCategory', d.salesCategoryId)) e['salesCategoryId'] = 'Choose a leaf category, not a group.';
  for (const a of templateOf(d)) {
    const v = (d.attributes[a.code] ?? '').trim();
    const k = `attributes.${a.code}`;
    if (a.required && !v) { if (strict) e[k] = `${a.label} is required by the ${lookup(d.attributeSetId)?.name ?? ''} template.`; }
    else if (v && a.type === 'number' && !Number.isFinite(Number(v))) e[k] = `${a.label} must be a number.`;
    else if (v && a.type === 'select' && !a.options?.includes(v)) e[k] = `Choose a valid ${a.label}.`;
    else if (v.length > 200) e[k] = `${a.label} can be at most 200 characters.`;
  }
  d.certs.forEach((c, i) => {
    const k = `certs.${i}`;
    if (!c.certType || !c.certNo.trim()) e[k] = 'Enter the certificate type and number, or remove this row.';
    else if (c.validFrom && c.expiry && c.validFrom > c.expiry) e[k] = 'Valid from must be on or before the expiry date.';
    else if (c.docId && !d.docs.some((x) => x.id === c.docId)) e[k] = 'The attached file is no longer on this product.';
    else if (c.expiry) {
      const days = Math.round((new Date(c.expiry + 'T00:00:00').getTime() - ctx.today.getTime()) / 86400000);
      if (days < 0) w[k] = `${c.certType} certificate ${c.certNo} expired on ${c.expiry}.`;
      else if (days <= 30) w[k] = `${c.certType} certificate ${c.certNo} expires in ${days} day${days === 1 ? '' : 's'}.`;
    }
  });

  // 3. Units & Physical
  const conv = new Set<string>();
  d.uomConv.forEach((r, i) => {
    const k = `uomConv.${i}`;
    if (!r.fromUom || !r.toUom || r.factor == null) e[k] = 'Enter both units and a factor, or remove this row.';
    else if (!UOM_MAP.has(r.fromUom) || !UOM_MAP.has(r.toUom)) e[k] = 'Choose valid units.';
    else if (r.fromUom === r.toUom) e[k] = 'Convert between two different units.';
    else if (!(r.factor > 0)) e[k] = 'The factor must be greater than 0.';
    else if (decimals(r.factor) > 6) e[k] = 'The factor can have at most 6 decimal places.';
    else if (conv.has(`${r.fromUom}>${r.toUom}`) || conv.has(`${r.toUom}>${r.fromUom}`)) e[k] = `${r.fromUom} to ${r.toUom} is already defined.`;
    conv.add(`${r.fromUom}>${r.toUom}`);
  });
  const hasConversion = (u: string) => !u || u === d.baseUom || [...conv].some((c) => c === `${u}>${d.baseUom}` || c === `${d.baseUom}>${u}`)
    || (UOM_MAP.get(u)?.cls === UOM_MAP.get(d.baseUom)?.cls && UOM_MAP.get(u)?.cls !== 'count');
  const needConv: [string, string, string][] = [];
  if (d.isPurchasable) needConv.push(['purchaseUom', d.purchaseUom, 'Purchase UoM']);
  if (d.isSellable) needConv.push(['salesUom', d.salesUom, 'Sales UoM']);
  if (d.isCatchWeight) needConv.push(['secondaryUom', d.secondaryUom, 'Secondary UoM']);
  d.packLevels.forEach((p, i) => needConv.push([`packLevels.${i}`, p.uom, `Pack level ${p.level}`]));
  for (const [k, u, label] of needConv) {
    if (u && !hasConversion(u) && !e[k]) e[k] = `${label} ${u} needs a conversion to the base unit ${d.baseUom}. Add it under UoM Conversions.`;
  }
  if (d.netWeight != null && d.grossWeight != null && d.grossWeight < d.netWeight) e['grossWeight'] = 'Gross weight must be at least the net weight.';
  if (d.tempMin != null && d.tempMax != null && d.tempMin > d.tempMax) e['tempMax'] = 'The maximum temperature must be at least the minimum.';
  const levels = new Set<string>();
  d.packLevels.forEach((p, i) => {
    const k = `packLevels.${i}`;
    if (e[k]) return;
    if (!p.level || !p.uom || p.qty == null) e[k] = 'Enter the level, unit and quantity, or remove this row.';
    else if (!(p.qty > 0)) e[k] = 'The quantity must be greater than 0.';
    else if (levels.has(p.level)) e[k] = `There is already a ${p.level} level.`;
    levels.add(p.level);
  });

  // 4. Variants
  if (d.isVariantMaster !== (d.productSubtype === 'Product master')) e['isVariantMaster'] = 'Variant Enabled follows the subtype: only product masters have variants.';
  if (d.isVariantMaster) {
    const dims = dimsOfGroup(d.variantDimGroupId);
    if (dims.length > 4) w['variantDimGroupId'] = 'More than 4 active dimensions makes variants hard to manage.';
    for (const dim of dims) if (strict && !d.dimValues.some((x) => x.dimension === dim && x.allowed)) e[`dimValues.${dim}`] = `Allow at least one ${dim} value.`;
    const tokens = [...d.variantNameRule.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const bad = tokens.filter((t) => t !== 'Name' && !dims.includes(t as VariantDimension));
    if (/\{[^}]*$|^[^{]*\}/.test(d.variantNameRule) || (d.variantNameRule.match(/\{/g)?.length ?? 0) !== (d.variantNameRule.match(/\}/g)?.length ?? 0)) e['variantNameRule'] = 'Check the braces: tokens look like {Name} or {Color}.';
    else if (bad.length) e['variantNameRule'] = `Unknown token${bad.length === 1 ? '' : 's'} ${bad.map((t) => `{${t}}`).join(', ')}. Use {Name}${dims.map((x) => `, {${x}}`).join('')}.`;
    else if (d.variantNameRule && !tokens.length) e['variantNameRule'] = 'Include at least one token, for example {Name}.';
    const codes = new Set<string>();
    d.variants.forEach((v, i) => {
      const k = `variants.${i}`;
      if (e[k]) return;
      if (!v.variantName.trim()) e[k] = 'Enter the variant name.';
      else if (v.variantName.length > 150) e[k] = 'Variant names can be at most 150 characters.';
      else if (codes.has(v.variantCode)) e[k] = `Variant ${v.variantCode} appears twice.`;
      else if (dims.some((dim) => v.dims[dim] && !d.dimValues.some((x) => x.dimension === dim && x.value === v.dims[dim] && x.allowed))) e[k] = 'This variant uses a dimension value that is no longer allowed.';
      else if (isRetail(d) && !v.variantGtin) e[k] = `Variant ${v.variantCode} needs a GTIN for retail.`;
      else if (!VARIANT_STATUS.includes(v.variantStatus)) e[k] = 'Choose a valid variant status.';
      else if (v.variantStatus !== 'Inherit' && (STATUS_RANK[v.variantStatus] ?? 0) > (STATUS_RANK[d.lifecycleStatus] ?? 0)) e[k] = `Variant status can't be more active than the master (${d.lifecycleStatus}).`;
      else if (v.variantWeight != null && !(v.variantWeight >= 0)) e[k] = "Weight override can't be negative.";
      codes.add(v.variantCode);
    });
  } else if (d.variants.length) e['variants'] = 'Only product masters can have variants.';

  // 5. Inventory
  if (d.isStocked && isService(d)) e['isStocked'] = 'Services are not stocked.';
  if (d.shelfLifeDays != null && d.minRemShelfDays != null && d.minRemShelfDays > d.shelfLifeDays) e['minRemShelfDays'] = 'Minimum remaining shelf life can’t be longer than the shelf life.';
  if (d.allowNegative && ctx.role !== 'superadmin' && !(ctx.original?.allowNegative)) e['allowNegative'] = 'Only a Super Admin can allow negative stock.';
  for (const site of sites) {
    const s = d.sites[site];
    const k = (x: string) => siteKey(x, site, active);
    const where = site === active ? '' : ` (site ${siteName(site)})`;
    if (d.isStocked) {
      if (s.pickingStrategy === 'FEFO' && d.shelfLifeDays == null) e[k('pickingStrategy')] = `FEFO picking needs a shelf life${where}.`;
      const wh = lookup(s.defaultWhId);
      if (s.defaultWhId != null && Number(wh?.attrs?.['site']) !== Number(site)) e[k('defaultWhId')] = `The default warehouse must belong to this site${where}.`;
      if (s.defaultLocId != null) {
        const loc = lookup(s.defaultLocId);
        if (s.defaultWhId == null) e[k('defaultLocId')] = `Choose the default warehouse first${where}.`;
        else if (Number(loc?.attrs?.['warehouse']) !== s.defaultWhId) e[k('defaultLocId')] = `The default location must be in the default warehouse${where}.`;
      }
      if (s.isPhantom) e[k('isPhantom')] = `Phantom items are never stocked: clear Stocked Item first${where}.`;
    }
    // 8. Manufacturing
    if (!isService(d)) {
      if (isMake(s)) {
        const bom = lookup(s.defaultBomId);
        if (bom && bom.attrs?.['status'] !== 'Approved') e[k('defaultBomId')] = `${bom.code} is ${String(bom.attrs?.['status'] ?? 'not approved').toLowerCase()}: choose an approved BOM${where}.`;
      }
      if (s.cobyRole !== 'None' && s.mfgType !== 'Process') e[k('cobyRole')] = `Co- and by-products are for process manufacturing only${where}.`;
    }
    // 9. Planning
    if (s.planningMethod === 'Min-Max' && s.maxQty != null && s.reorderPoint != null && !(s.maxQty > s.reorderPoint)) e[k('maxQty')] = `Max Qty must be greater than the minimum${where}.`;
    // 10. Site status can't be less restrictive than the global status
    if (['Blocked', 'Obsolete', 'Archived'].includes(d.lifecycleStatus) && s.siteStatus !== 'Inherit') e[k('siteStatus')] = `The product is ${d.lifecycleStatus.toLowerCase()} everywhere, so the site can only inherit that${where}.`;
  }

  // 6. Procurement
  if (d.isPurchasable) {
    if (d.primaryVendorId != null && !d.vendors.some((v) => v.vendorId === d.primaryVendorId)) e['primaryVendorId'] = 'The primary vendor must be on the Approved Vendor List.';
    d.vendors.forEach((v, i) => {
      const k = `vendors.${i}`;
      if (v.vendorId == null || lookup(v.vendorId)?.list !== 'vendor') e[k] = 'Choose the vendor, or remove this row.';
      else if (v.validFrom && v.validTo && v.validFrom > v.validTo) e[k] = 'Valid from must be on or before valid to.';
      else if (v.price != null && (!(v.price >= 0) || decimals(v.price) > 4)) e[k] = 'Enter a price of 0 or more, with up to 4 decimals.';
      else if (v.price != null && !CURRENCIES.includes(v.ccy)) e[k] = 'Choose the currency of the price.';
      else if (v.moq != null && v.moq < 0) e[k] = "MOQ can't be negative.";
      else if (v.leadTime != null && (!Number.isInteger(v.leadTime) || v.leadTime < 0)) e[k] = 'Lead time is a whole number of days.';
      else if (v.vendorItem.length > 60) e[k] = 'Vendor item can be at most 60 characters.';
      else {
        const clash = d.vendors.findIndex((o, j) => j < i && o.vendorId === v.vendorId && (o.validFrom || '0000') <= (v.validTo || '9999') && (v.validFrom || '0000') <= (o.validTo || '9999'));
        if (clash >= 0) e[k] = `${lookup(v.vendorId)?.name}'s validity overlaps row ${clash + 1}.`;
      }
    });
  }

  // 9. Costing
  if (d.valuationMethod === 'LIFO') e['valuationMethod'] = 'LIFO is not allowed under IFRS.';

  // 10. Lifecycle
  if (d.effFrom && d.effTo && d.effFrom > d.effTo) e['effTo'] = 'Effective To must be on or after Effective From.';
  if (d.replacedById != null && d.replacedById === d.productId) e['replacedById'] = "A product can't replace itself.";
  if (ctx.original && ctx.original.lifecycleStatus !== 'Draft' && (!d.changeReason.trim() || d.changeReason.trim() === ctx.original.changeReason.trim())) {
    e['changeReason'] = `Give a reason for changing a product that is ${ctx.original.lifecycleStatus.toLowerCase()}.`;
  }
  d.docs.forEach((x, i) => { if (!x.docType) e[`docs.${i}`] = 'Choose the attachment type.'; });

  // Locked fields can't change
  if (ctx.original) {
    for (const key of LOCK_KEYS) {
      const before = getVal(ctx.original, key, active);
      const after = getVal(d, key, active);
      const reason = lockReason(key, ctx.original, ctx.role);
      if (reason && JSON.stringify(before ?? null) !== JSON.stringify(after ?? null) && !['lifecycleStatus', 'versionNo', 'productCode'].includes(key)) e[key] = `${FIELD_MAP.get(key)!.label}: ${reason}`;
    }
    if (d.productCode !== ctx.original.productCode) e['productCode'] = "The product number can't change.";
    if (d.lifecycleStatus !== ctx.original.lifecycleStatus) e['lifecycleStatus'] = 'Change the status through the workflow.';
    d.variants.forEach((v, i) => {
      const was = ctx.original!.variants.find((o) => o.id === v.id);
      if (was && was.variantCode !== v.variantCode) e[`variants.${i}`] = "Variant numbers can't change.";
    });
  }
  return { errors: e, warnings: w };
}

/* ---------------- Completeness ---------------- */
/** Share of mandatory fields that are filled (all sites), plus what is missing. */
export function completeness(d: ReleasedProduct): { pct: number; filled: number; total: number; missing: { key: string; label: string; section: SectionId; site?: string }[] } {
  let total = 0; let filled = 0;
  const missing: { key: string; label: string; section: SectionId; site?: string }[] = [];
  const sites = Object.keys(d.sites);
  for (const f of FIELDS) {
    if (['hidden', 'code', 'readonly', 'progress', 'status', 'datetime'].includes(f.kind)) continue;
    for (const site of SITE_KEYS.has(f.key) ? sites : [sites[0] ?? '']) {
      if (!required(f.key, d, site)) continue;
      total++;
      if (isEmpty(getVal(d, f.key, site))) missing.push({ key: f.key, label: f.label, section: f.section, ...(SITE_KEYS.has(f.key) ? { site } : {}) });
      else filled++;
    }
  }
  for (const a of templateOf(d)) {
    if (!a.required) continue;
    total++;
    if ((d.attributes[a.code] ?? '').trim()) filled++;
    else missing.push({ key: `attributes.${a.code}`, label: a.label, section: 'classification' });
  }
  if (d.isVariantMaster) {
    for (const dim of dimsOfGroup(d.variantDimGroupId)) {
      total++;
      if (d.dimValues.some((x) => x.dimension === dim && x.allowed)) filled++;
      else missing.push({ key: `dimValues.${dim}`, label: `Allowed ${dim} values`, section: 'variants' });
    }
  }
  const pct = total ? Math.floor((filled / total) * 10000) / 100 : 100;
  return { pct, filled, total, missing };
}

/* ---------------- Workflow ---------------- */
export type Action = 'submit' | 'approve' | 'reject' | 'block' | 'unblock' | 'phaseOut' | 'obsolete' | 'archive';
export interface Transition { action: Action; label: string; icon: string; from: Lifecycle[]; to: Lifecycle; reason: boolean; primary?: boolean; danger?: boolean }
export const TRANSITIONS: Transition[] = [
  { action: 'submit', label: 'Submit for review', icon: 'send', from: ['Draft'], to: 'In Review', reason: false, primary: true },
  { action: 'approve', label: 'Approve', icon: 'check', from: ['In Review'], to: 'Active', reason: false, primary: true },
  { action: 'reject', label: 'Reject', icon: 'x', from: ['In Review'], to: 'Draft', reason: true, danger: true },
  { action: 'block', label: 'Block', icon: 'lock', from: ['Active', 'Phase-Out'], to: 'Blocked', reason: true, danger: true },
  { action: 'unblock', label: 'Unblock', icon: 'refresh', from: ['Blocked'], to: 'Active', reason: true },
  { action: 'phaseOut', label: 'Phase out', icon: 'trend', from: ['Active'], to: 'Phase-Out', reason: true },
  { action: 'obsolete', label: 'Make obsolete', icon: 'alert', from: ['Phase-Out', 'Blocked'], to: 'Obsolete', reason: true, danger: true },
  { action: 'archive', label: 'Archive', icon: 'history', from: ['Obsolete'], to: 'Archived', reason: false },
];
/** What each status allows, shown on the record. */
export const ALLOWED_TRANSACTIONS: Record<Lifecycle, string> = {
  Draft: 'No transactions until approved',
  'In Review': 'No transactions while in review',
  Active: 'Purchase, sales, production and inventory',
  Blocked: 'No new transactions; stock counts only',
  'Phase-Out': 'Sales of remaining stock; no new purchasing or production',
  Obsolete: 'Inventory adjustments only',
  Archived: 'Read only',
};
export interface TransitionInput { action: Action; reason?: string; effectiveDate?: string; replacedById?: number | null }

export const transitionsFor = (d: ReleasedProduct) => TRANSITIONS.filter((t) => t.from.includes(d.lifecycleStatus));

/** Why a transition can't run now, or ''. `completenessPct` and `errors` come from the current product. */
export function transitionError(d: ReleasedProduct, input: TransitionInput, user: { id: string; role: RuleContext['role'] }, today: Date, problems: Problems): string {
  const t = TRANSITIONS.find((x) => x.action === input.action);
  if (!t) return 'Unknown workflow action.';
  if (!t.from.includes(d.lifecycleStatus)) return `A product that is ${d.lifecycleStatus} can't be ${t.label.toLowerCase().replace('make ', 'made ')}d.`.replace('dd.', 'd.');
  if (d.scheduledStatus) return `A change to ${d.scheduledStatus} is already scheduled for ${d.scheduledOn}. Wait for it, or cancel it first.`;
  if (t.reason && !(input.reason ?? '').trim()) return 'Give a reason for this change.';
  if ((input.reason ?? '').length > 500) return 'The reason can be at most 500 characters.';
  if (input.effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate)) return 'Use a valid effective date.';
  if (input.effectiveDate && input.effectiveDate < iso(today)) return "The effective date can't be in the past.";
  if (input.action === 'submit') {
    const c = completeness(d);
    if (c.pct < 100) return `Complete all mandatory fields before submitting: ${c.pct}% done, ${c.missing.length} missing (${c.missing.slice(0, 3).map((m) => m.label).join(', ')}${c.missing.length > 3 ? '…' : ''}).`;
    const n = Object.keys(problems.errors).length;
    if (n) return `Fix ${n} problem${n === 1 ? '' : 's'} before submitting.`;
  }
  if (input.action === 'approve' && d.submittedBy === user.id && user.role !== 'superadmin') return 'Someone other than the person who submitted it must approve it.';
  if (input.replacedById != null && input.replacedById === d.productId) return "A product can't replace itself.";
  return '';
}

/** Applies a transition: now, or scheduled when the effective date is in the future. */
export function applyTransition(d: ReleasedProduct, input: TransitionInput, user: { id: string; name: string }, now: Date) {
  const t = TRANSITIONS.find((x) => x.action === input.action)!;
  const today = iso(now);
  const eff = input.effectiveDate || today;
  if (input.reason) d.changeReason = input.reason.trim();
  if (input.replacedById !== undefined) d.replacedById = input.replacedById;
  if (input.action === 'submit') d.submittedBy = user.id;
  if (eff > today) { d.scheduledStatus = t.to; d.scheduledOn = eff; return; }
  setStatus(d, t.to, eff, input.action === 'approve');
}
function setStatus(d: ReleasedProduct, to: Lifecycle, eff: string, approved: boolean) {
  d.lifecycleStatus = to;
  d.statusEffDate = eff;
  if (approved) { d.versionNo += 1; d.submittedBy = ''; }
  if (to === 'Draft') d.submittedBy = '';
  if (['Blocked', 'Obsolete', 'Archived'].includes(to)) for (const s of Object.values(d.sites)) s.siteStatus = 'Inherit';
  for (const v of d.variants) if (v.variantStatus !== 'Inherit' && (STATUS_RANK[v.variantStatus] ?? 0) > (STATUS_RANK[to] ?? 0)) v.variantStatus = 'Inherit';
}
/** Applies a scheduled status change once its date arrives. Returns true when something changed. */
export function applySchedule(d: ReleasedProduct, now: Date): boolean {
  if (!d.scheduledStatus || d.scheduledOn > iso(now)) return false;
  setStatus(d, d.scheduledStatus as Lifecycle, d.scheduledOn, d.scheduledStatus === 'Active' && d.lifecycleStatus === 'In Review');
  d.scheduledStatus = ''; d.scheduledOn = '';
  return true;
}
export function cancelSchedule(d: ReleasedProduct) { d.scheduledStatus = ''; d.scheduledOn = ''; }

/* ---------------- Derived values kept in step ---------------- */
/** Fills values the specification derives: subtype → variant enabled, category → template, search name, volume. */
export function normalize(d: ReleasedProduct, uomToBase = (c: string) => UOM_MAP.get(c)?.toBase ?? 0) {
  d.isVariantMaster = d.productSubtype === 'Product master';
  syncTemplate(d);
  if (!d.searchName.trim() && d.productName.trim()) d.searchName = d.productName.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!d.volumeOverride) {
    if (d.length == null || d.width == null || d.height == null) d.volume = null;
    else {
      const l = uomToBase(d.dimensionUom); const v = uomToBase(d.volumeUom);
      d.volume = l && v ? Math.round(((d.length * l) * (d.width * l) * (d.height * l) / v) * 1e6) / 1e6 : d.volume;
    }
  }
  if (d.productType === 'Service') d.isStocked = false;
  if (!d.isStocked) for (const s of Object.values(d.sites)) { if (d.productType === 'Service') s.isPhantom = false; }
  d.completenessPct = completeness(d).pct;
}

/** A short reference to a product for the uniqueness checks. */
export const refOf = (d: ReleasedProduct): ProductRef => ({
  productId: d.productId, productCode: d.productCode, productName: d.productName, manufacturerId: d.manufacturerId, mfrPartNo: d.mfrPartNo,
  gtins: [d.primaryGtin, ...d.packLevels.map((p) => p.gtin), ...d.variants.map((v) => v.variantGtin)].filter(Boolean),
});

/** The Released Products list row (kept in the record store for search, KPIs and related grids). */
export function listRow(d: ReleasedProduct) {
  return {
    _id: `${d.company}-${d.productCode}`, id: `${d.company}-${d.productCode}`, code: d.productCode, name: d.productName, company: d.company,
    category: ITEM_CATEGORY_MAP.get(d.itemCategoryCode)?.name ?? d.itemCategoryCode, type: d.productType, unit: d.baseUom,
    price: d.isSellable ? d.baseSalesPrice ?? 0 : 0, completeness: d.completenessPct, status: d.lifecycleStatus,
  };
}
export const parseReleaseId = (id: string): { company: string; code: string } | null => {
  const i = id.indexOf('-');
  return i > 0 ? { company: id.slice(0, i), code: id.slice(i + 1) } : null;
};

export { SECTIONS, LIFECYCLE, DIMENSION_VALUES, sitesOf };
export type { SiteData };
