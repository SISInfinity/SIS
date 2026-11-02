/**
 * Released Products: the record shape and the field specification. Plain TypeScript, shared by the app and the API.
 *
 * Every field states its section, data level and database column. Data levels decide where a value is stored:
 *  - Global: the product's base details, one value everywhere (table `product`)
 *  - Company: price, tax, stock, sales, purchasing, planning and costing, per company the product is released to (`product_company`)
 * Child grids have their own tables (`product_uom_conv`, `product_vendor` ...).
 */
import {
  ATP_RULES, COMPANIES, CURRENCIES, DIMENSION_VALUES, ITEM_CATEGORY_MAP, type ListName, POSTING_GROUPS, TAX_GROUPS, type VariantDimension,
  companyFacts, lookupId, sitesOf,
} from './product-masters';

export type Level = 'Global' | 'Company';
export type SectionId = 'general' | 'classification' | 'units' | 'variants' | 'inventory' | 'procurement' | 'sales' | 'manufacturing' | 'costing' | 'lifecycle';
export const SECTIONS: { id: SectionId; no: number; title: string }[] = [
  { id: 'general', no: 1, title: 'General' }, { id: 'classification', no: 2, title: 'Classification' },
  { id: 'units', no: 3, title: 'Units & Physical' }, { id: 'variants', no: 4, title: 'Variants' },
  { id: 'inventory', no: 5, title: 'Inventory' }, { id: 'procurement', no: 6, title: 'Procurement' },
  { id: 'sales', no: 7, title: 'Sales' }, { id: 'manufacturing', no: 8, title: 'Manufacturing' },
  { id: 'costing', no: 9, title: 'Costing & Planning' }, { id: 'lifecycle', no: 10, title: 'Lifecycle & Workflow' },
];

export const LIFECYCLE = ['Draft', 'In Review', 'Active', 'Blocked', 'Phase-Out', 'Obsolete', 'Archived'] as const;
export type Lifecycle = typeof LIFECYCLE[number];

/* ---------------- Child rows ---------------- */
export interface CertRow { id: string; certType: string; certNo: string; issuer: string; validFrom: string; expiry: string; docId: string }
export interface UomConvRow { id: string; fromUom: string; toUom: string; factor: number | null }
export interface PackLevelRow { id: string; level: string; uom: string; qty: number | null; gtin: string; length: number | null; width: number | null; height: number | null }
export interface DimValueRow { id: string; dimension: VariantDimension; value: string; allowed: boolean }
export interface VariantRow {
  id: string; variantCode: string; variantName: string; variantGtin: string; variantStatus: string;
  /** Company level: added to the master's base sales price in this company. */
  variantPriceAdj: number | null;
  /** Null inherits the master's net weight. */
  variantWeight: number | null;
  /** The dimension values this variant stands for, e.g. { Size: 'L', Color: 'NVY' }. */
  dims: Partial<Record<VariantDimension, string>>;
}
export interface VendorRow {
  id: string; vendorId: number | null; vendorItem: string; leadTime: number | null; moq: number | null; price: number | null; ccy: string;
  validFrom: string; validTo: string; priority: number | null;
}
export interface DocRow {
  id: string; docType: string; fileName: string; mime: string; size: number; version: number;
  /** Virus scan result. Files stay "Pending" until a scanner is connected to the server. */
  scanStatus: 'Pending' | 'Clean' | 'Infected';
  uploadedBy: string; uploadedAt: string;
  /** Demo mode keeps the file in the browser as a data URL; the API stores bytes separately and leaves this empty. */
  dataUrl?: string;
}

/** A product as released to one company: its global base details and that company's values. */
export interface ReleasedProduct {
  /* 1. General (Global) */
  productId: number | null; productCode: string; productName: string; searchName: string; longDescription: string;
  productType: string; productSubtype: string; itemCategoryCode: string; brandId: number | null; manufacturerId: number | null;
  mfrPartNo: string; primaryGtin: string; legacyCode: string; imageRef: string; ownerCompanyId: string;
  /* 2. Classification */
  categoryId: number | null; procCategoryId: number | null; salesCategoryId: number | null; attributeSetId: number | null;
  attributes: Record<string, string>; hsCode: string; originCountry: string; isHazardous: boolean; unNumber: string;
  certs: CertRow[]; tags: string;
  /* 3. Units & Physical */
  baseUom: string; uomConv: UomConvRow[]; isCatchWeight: boolean; secondaryUom: string;
  netWeight: number | null; grossWeight: number | null; weightUom: string; length: number | null; width: number | null; height: number | null;
  dimensionUom: string; volume: number | null; volumeOverride: boolean; volumeUom: string; packLevels: PackLevelRow[];
  tempMin: number | null; tempMax: number | null;
  /* 4. Variants */
  isVariantMaster: boolean; variantTech: string; variantDimGroupId: number | null; dimValues: DimValueRow[]; variantNameRule: string;
  variants: VariantRow[]; configModelId: number | null;
  /* 5. Inventory (Company + Global) */
  isStocked: boolean; storageDimGroupId: number | null; isBatchTracked: boolean; serialControl: string; batchSeqId: number | null;
  shelfLifeDays: number | null; minRemShelfDays: number | null; allowNegative: boolean;
  /* 6. Procurement (Company) */
  isPurchasable: boolean; purchaseUom: string; primaryVendorId: number | null; vendors: VendorRow[]; buyerGroupId: number | null;
  purchMoq: number | null; purchMultiple: number | null; stdPurchPrice: number | null; purchCurrency: string; purchTaxGroupId: number | null;
  tolOver: number | null; tolUnder: number | null; matchPolicy: string;
  /* 7. Sales (Company + Global) */
  isSellable: boolean; salesUom: string; baseSalesPrice: number | null; salesCurrency: string; salesTaxGroupId: number | null;
  priceGroupId: number | null; discountGroupId: number | null; salesMoq: number | null; salesMultiple: number | null; shipSiteId: number | null;
  salesChannels: string[]; isReturnable: boolean; returnDays: number | null; warrantyMonths: number | null; salesText: string;
  /* 8. Manufacturing (Global part) */
  revision: string;
  /* 9. Costing (Company part) */
  valuationMethod: string; postingGroupId: number | null; costGroupId: number | null; profitCenterId: number | null;
  /* Company values for stock, planning, production and costing */
  abcClass: string;
  pickingStrategy: string; defaultWhId: number | null; defaultLocId: number | null; cycleCountClass: string; qcOnReceipt: boolean;
  purchLeadDays: number | null; atpRuleId: number | null;
  supplyType: string; mfgType: string; defaultBomId: number | null; defaultRouteId: number | null; prodLeadDays: number | null;
  prodSchedulerId: number | null; flushPrinciple: string; scrapPct: number | null; yieldPct: number | null; isPhantom: boolean; cobyRole: string;
  standardCost: number | null; avgCost: number | null; lastPurchCost: number | null; costingLotSize: number | null;
  planningMethod: string; plannerId: number | null; safetyStock: number | null; reorderPoint: number | null; maxQty: number | null; fixedOrderQty: number | null;
  companyStatus: string;
  /* 10. Lifecycle & Workflow (Global) */
  lifecycleStatus: Lifecycle; statusEffDate: string; changeReason: string; replacedById: number | null; effFrom: string; effTo: string;
  versionNo: number; completenessPct: number; createdBy: string; createdAt: string; modifiedBy: string; modifiedAt: string; docs: DocRow[];
  /* Workflow bookkeeping */
  scheduledStatus: string; scheduledOn: string; submittedBy: string;
  /** Date of the first stock transaction. Product number, base UoM, tracking and valuation lock from then on. */
  firstTransactionAt: string;
  /* Context */
  /** Company this record is released to (the company-level values belong to it). */
  company: string;
  /** Companies the product is released to (read-only). */
  releasedTo: string[];
  _version?: number;
}

/* ---------------- Field specification ---------------- */
export type Kind =
  | 'hidden' | 'code' | 'text' | 'textarea' | 'rich' | 'select' | 'lookup' | 'tree' | 'check' | 'int' | 'decimal' | 'currency' | 'percent'
  | 'date' | 'datetime' | 'readonly' | 'tags' | 'chips' | 'gtin' | 'image' | 'status' | 'progress' | 'calc';

export interface FieldDef {
  key: string;
  /** Database column (snake_case, as in the specification). */
  col: string;
  label: string;
  section: SectionId;
  /** Fieldset inside the section. */
  group: string;
  level: Level;
  kind: Kind;
  /** PostgreSQL type of the column. */
  sql: string;
  /** Text length, or digits for numbers. */
  max?: number;
  /** Decimal places. */
  scale?: number;
  /** Lowest / highest value allowed for numbers. */
  min?: number;
  maxValue?: number;
  /** Set when a value must be greater than `min` (not equal). */
  minExclusive?: boolean;
  list?: ListName | 'uom' | 'itemCategory' | 'company' | 'country' | 'currency' | 'product';
  /** UoM class for UoM pickers. */
  uomClass?: 'weight' | 'length' | 'volume';
  options?: readonly string[];
  unit?: string;
  /** The default or list of values from the specification, shown as help. */
  def?: string;
  /** The validation / business rule from the specification, shown as help. */
  rule?: string;
}

const F = (section: SectionId, group: string, level: Level, key: string, col: string, label: string, kind: Kind, sql: string, x: Partial<FieldDef> = {}): FieldDef =>
  ({ key, col, label, section, group, level, kind, sql, ...x });

export const SERIAL_CONTROL = ['None', 'On Receipt', 'On Issue'];
export const PICKING = ['FIFO', 'FEFO', 'LIFO', 'Manual'];
export const CYCLE_COUNT = ['A (monthly)', 'B (quarterly)', 'C (yearly)'];
export const MATCH_POLICY = ['2-way', '3-way', '4-way'];
export const SALES_CHANNELS = ['B2B', 'B2C', 'POS', 'eCommerce', 'Export'];
export const SUPPLY_TYPES = ['Buy', 'Make', 'Both', 'Subcontract', 'Transfer'];
export const MFG_TYPES = ['Discrete', 'Process', 'Lean', 'Assembly'];
export const FLUSHING = ['Manual', 'Start', 'Finish', 'Available'];
export const COBY_ROLES = ['None', 'Co-product', 'By-product'];
/** LIFO is not allowed under IFRS, so it is not offered. */
export const VALUATION = ['Standard', 'Moving Average', 'FIFO', 'Weighted Avg'];
export const PLANNING = ['MRP', 'Reorder Point', 'Min-Max', 'Forecast', 'None'];
export const COMPANY_STATUS = ['Inherit', 'Blocked for purchase', 'Blocked for sales', 'Blocked for production'];
export const VARIANT_TECH = ['Predefined', 'Dimension-based', 'Rule-based'];
export const VARIANT_STATUS = ['Inherit', 'Draft', 'Active', 'Blocked', 'Phase-Out', 'Obsolete'];
export const CERT_TYPES = ['Halal', 'ESMA', 'CE', 'RoHS', 'GSO', 'SASO', 'ISO 9001', 'UL'];
export const DOC_TYPES = ['Spec sheet', 'MSDS/SDS', 'Certificate', 'Image', 'Other'];
export const PACK_LEVELS = ['Each', 'Inner', 'Case', 'Pallet'];

export const FIELDS: FieldDef[] = [
  /* 1. General */
  F('general', 'Identification', 'Global', 'productId', 'product_id', 'Product ID', 'hidden', 'bigint', { def: 'Auto (identity)', rule: 'Surrogate key, never shown or re-used' }),
  F('general', 'Identification', 'Global', 'productCode', 'product_code', 'Product Number', 'code', 'varchar(40)', { max: 40, def: 'Number sequence per Item Category', rule: 'Unique, uppercase, no spaces; locked after first transaction' }),
  F('general', 'Identification', 'Global', 'productName', 'product_name', 'Product Name', 'text', 'varchar(120)', { max: 120, rule: 'Translatable; duplicate-name warning' }),
  F('general', 'Identification', 'Global', 'searchName', 'search_name', 'Search Name', 'text', 'varchar(40)', { max: 40, def: 'Derived from name', rule: 'Used in lookups and POS' }),
  F('general', 'Identification', 'Global', 'productType', 'product_type', 'Product Type', 'select', 'varchar(10)', { max: 10, options: ['Item', 'Service'], def: 'Item | Service', rule: 'Service = non-stock; drives which tabs appear' }),
  F('general', 'Identification', 'Global', 'productSubtype', 'product_subtype', 'Product Subtype', 'select', 'varchar(15)', { max: 15, options: ['Product', 'Product master'], def: 'Product | Product master', rule: 'Product master enables variants' }),
  F('general', 'Identification', 'Global', 'itemCategoryCode', 'item_category_code', 'Item Category', 'select', 'varchar(10)', { max: 10, list: 'itemCategory', def: 'RM, SFG, FG, TRD, CONS, SPARE, PKG, SRV, KIT', rule: 'Drives template, number range, default posting group' }),
  F('general', 'Description', 'Global', 'longDescription', 'long_description', 'Long Description', 'rich', 'varchar(4000)', { max: 4000, rule: 'Translatable; printed on spec sheets' }),
  F('general', 'Manufacturer and codes', 'Global', 'brandId', 'brand_id', 'Brand', 'lookup', 'bigint', { list: 'brand', def: 'Brand master' }),
  F('general', 'Manufacturer and codes', 'Global', 'manufacturerId', 'manufacturer_id', 'Manufacturer', 'lookup', 'bigint', { list: 'party', def: 'Party master', rule: 'Required if Manufacturer Part No entered' }),
  F('general', 'Manufacturer and codes', 'Global', 'mfrPartNo', 'mfr_part_no', 'Manufacturer Part No.', 'text', 'varchar(60)', { max: 60, rule: 'Unique per manufacturer' }),
  F('general', 'Manufacturer and codes', 'Global', 'primaryGtin', 'primary_gtin', 'Primary GTIN / Barcode', 'gtin', 'varchar(14)', { max: 14, rule: 'GS1 check-digit validation; mandatory for retail/FG' }),
  F('general', 'Manufacturer and codes', 'Global', 'legacyCode', 'legacy_code', 'Legacy Product Code', 'text', 'varchar(40)', { max: 40, rule: 'Indexed for migration lookups' }),
  F('general', 'Image and ownership', 'Global', 'imageRef', 'image_ref', 'Product Image', 'image', 'varchar(500)', { max: 500, rule: 'Stored in DMS; JPG/PNG ≤ 5 MB' }),
  F('general', 'Image and ownership', 'Global', 'ownerCompanyId', 'owner_company_id', 'Owning Company', 'lookup', 'varchar(5)', { list: 'company', def: "User's company", rule: 'Company that governs the global record' }),

  /* 2. Classification */
  F('classification', 'Categories', 'Global', 'categoryId', 'category_id', 'Primary Category', 'tree', 'bigint', { list: 'category', def: 'Category hierarchy (leaf only)', rule: 'Leaf node only; drives attribute template' }),
  F('classification', 'Categories', 'Global', 'procCategoryId', 'proc_category_id', 'Procurement Category', 'tree', 'bigint', { list: 'procCategory', def: 'Procurement hierarchy', rule: 'Mandatory if Purchasable' }),
  F('classification', 'Categories', 'Global', 'salesCategoryId', 'sales_category_id', 'Sales Category', 'tree', 'bigint', { list: 'salesCategory', def: 'Sales hierarchy', rule: 'Used in sales reporting & pricing' }),
  F('classification', 'Categories', 'Global', 'attributeSetId', 'attribute_set_id', 'Attribute Template', 'readonly', 'bigint', { list: 'attributeSet', def: 'Inherited from Primary Category', rule: 'Defines dynamic attributes' }),
  F('classification', 'Trade and compliance', 'Global', 'hsCode', 'hs_code', 'HS / Customs Tariff Code', 'lookup', 'varchar(12)', { max: 12, list: 'hs', def: 'HS master (GCC 8-digit)', rule: 'Mandatory if imported/exported' }),
  F('classification', 'Trade and compliance', 'Global', 'originCountry', 'origin_country', 'Country of Origin', 'select', 'char(2)', { max: 2, list: 'country', def: 'Country master', rule: 'Mandatory with HS code' }),
  F('classification', 'Trade and compliance', 'Global', 'isHazardous', 'is_hazardous', 'Hazardous Material', 'check', 'boolean', { def: 'False', rule: 'If true, UN No. & Hazard Class mandatory' }),
  F('classification', 'Trade and compliance', 'Global', 'unNumber', 'un_number', 'UN Number / Hazard Class', 'lookup', 'varchar(10)', { max: 10, list: 'dg', def: 'DG master', rule: 'Required when hazardous' }),
  F('classification', 'Stock value', 'Company', 'abcClass', 'abc_class', 'ABC Class (Value)', 'readonly', 'char(1)', { max: 1, def: 'A | B | C (system)', rule: 'Recalculated by ABC job' }),
  F('classification', 'Search', 'Global', 'tags', 'tags', 'Search Tags', 'tags', 'varchar(500)', { max: 500, rule: 'Comma separated; full-text indexed' }),

  /* 3. Units & Physical */
  F('units', 'Units of measure', 'Global', 'baseUom', 'base_uom', 'Base UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', def: 'UoM master', rule: 'Locked after first stock transaction' }),
  F('units', 'Units of measure', 'Global', 'isCatchWeight', 'is_catch_weight', 'Catch Weight Item', 'check', 'boolean', { def: 'False', rule: 'Enables secondary UoM' }),
  F('units', 'Units of measure', 'Global', 'secondaryUom', 'secondary_uom', 'Secondary UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', def: 'UoM master', rule: 'Required if catch weight' }),
  F('units', 'Weight', 'Global', 'netWeight', 'net_weight', 'Net Weight', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Mandatory for stocked items; Gross ≥ Net' }),
  F('units', 'Weight', 'Global', 'grossWeight', 'gross_weight', 'Gross Weight', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Mandatory for shippable items' }),
  F('units', 'Weight', 'Global', 'weightUom', 'weight_uom', 'Weight UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', uomClass: 'weight', def: 'KG', rule: 'Weight-class UoM only' }),
  F('units', 'Dimensions and volume', 'Global', 'length', 'length', 'Length', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Required for WMS slotting / freight' }),
  F('units', 'Dimensions and volume', 'Global', 'width', 'width', 'Width', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Required for WMS slotting / freight' }),
  F('units', 'Dimensions and volume', 'Global', 'height', 'height', 'Height', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Required for WMS slotting / freight' }),
  F('units', 'Dimensions and volume', 'Global', 'dimensionUom', 'dimension_uom', 'Dimension UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', uomClass: 'length', def: 'CM', rule: 'Length-class UoM only' }),
  F('units', 'Dimensions and volume', 'Global', 'volume', 'volume', 'Volume', 'calc', 'numeric(18,6)', { max: 18, scale: 6, min: 0, def: 'L × W × H', rule: 'Auto-calculated, overridable' }),
  F('units', 'Dimensions and volume', 'Global', 'volumeUom', 'volume_uom', 'Volume UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', uomClass: 'volume', def: 'M3', rule: 'Volume-class UoM only' }),
  F('units', 'Storage temperature', 'Global', 'tempMin', 'temp_min', 'Storage Temperature Min', 'decimal', 'numeric(5,2)', { max: 5, scale: 2, unit: '°C', min: -100, maxValue: 200, rule: 'Min ≤ Max; °C' }),
  F('units', 'Storage temperature', 'Global', 'tempMax', 'temp_max', 'Storage Temperature Max', 'decimal', 'numeric(5,2)', { max: 5, scale: 2, unit: '°C', min: -100, maxValue: 200, rule: 'Min ≤ Max; °C' }),

  /* 4. Variants */
  F('variants', 'Variant setup', 'Global', 'isVariantMaster', 'is_variant_master', 'Variant Enabled', 'readonly', 'boolean', { def: 'False', rule: 'True only when Subtype = Product Master' }),
  F('variants', 'Variant setup', 'Global', 'variantTech', 'variant_tech', 'Variant Technology', 'select', 'varchar(15)', { max: 15, options: VARIANT_TECH, def: 'Predefined | Dimension-based | Rule-based', rule: 'Predefined for fashion/size; Rule-based for configure-to-order' }),
  F('variants', 'Variant setup', 'Global', 'variantDimGroupId', 'variant_dim_group_id', 'Variant Dimension Group', 'select', 'bigint', { list: 'variantDimGroup', def: 'Size, Color, Style, Config, Version', rule: 'Max 4 active dimensions recommended' }),
  F('variants', 'Variant setup', 'Global', 'variantNameRule', 'variant_name_rule', 'Variant Naming Rule', 'text', 'varchar(200)', { max: 200, def: '{Name} - {Color} - {Size}', rule: 'Token validation' }),
  F('variants', 'Variant setup', 'Global', 'configModelId', 'config_model_id', 'Configuration Model', 'lookup', 'bigint', { list: 'configModel', rule: 'Required if Rule-based' }),

  /* 5. Inventory */
  F('inventory', 'Stocking', 'Company', 'isStocked', 'is_stocked', 'Stocked Item', 'check', 'boolean', { def: 'True (Item) / False (Service)', rule: 'False hides stock & WMS fields' }),
  F('inventory', 'Stocking', 'Company', 'storageDimGroupId', 'storage_dim_group_id', 'Storage Dimension Group', 'select', 'bigint', { list: 'storageDimGroup', def: 'Site-WH | Site-WH-Location | +License Plate', rule: 'Mandatory if stocked' }),
  F('inventory', 'Stocking', 'Company', 'allowNegative', 'allow_negative', 'Allow Negative Stock', 'check', 'boolean', { def: 'False', rule: 'Restricted by role' }),
  F('inventory', 'Tracking', 'Company', 'isBatchTracked', 'is_batch_tracked', 'Batch Tracked', 'check', 'boolean', { def: 'False', rule: 'Locked after first stock transaction' }),
  F('inventory', 'Tracking', 'Company', 'serialControl', 'serial_control', 'Serial Tracking', 'select', 'varchar(15)', { max: 15, options: SERIAL_CONTROL, def: 'None | On Receipt | On Issue', rule: 'Locked after first stock transaction' }),
  F('inventory', 'Tracking', 'Company', 'batchSeqId', 'batch_seq_id', 'Batch Number Sequence', 'lookup', 'bigint', { list: 'numberSeq', def: 'Number sequence', rule: 'Required if batch tracked' }),
  F('inventory', 'Shelf life', 'Global', 'shelfLifeDays', 'shelf_life_days', 'Shelf Life (days)', 'int', 'integer', { min: 1, maxValue: 36500, rule: 'Required if batch tracked & perishable' }),
  F('inventory', 'Shelf life', 'Global', 'minRemShelfDays', 'min_rem_shelf_days', 'Min. Remaining Shelf Life at Receipt (days)', 'int', 'integer', { min: 0, maxValue: 36500, rule: 'Receipt blocked if less' }),
  F('inventory', 'Warehousing', 'Company', 'pickingStrategy', 'picking_strategy', 'Picking Strategy', 'select', 'varchar(10)', { max: 10, options: PICKING, def: 'FIFO | FEFO | LIFO | Manual', rule: 'FEFO requires shelf life' }),
  F('inventory', 'Warehousing', 'Company', 'defaultWhId', 'default_wh_id', 'Default Warehouse', 'lookup', 'bigint', { list: 'warehouse', def: 'Warehouse master' }),
  F('inventory', 'Warehousing', 'Company', 'defaultLocId', 'default_loc_id', 'Default Location', 'lookup', 'bigint', { list: 'location', def: 'Loc master', rule: 'Must belong to default warehouse' }),
  F('inventory', 'Warehousing', 'Company', 'cycleCountClass', 'cycle_count_class', 'Cycle Count Class', 'select', 'varchar(15)', { max: 15, options: CYCLE_COUNT, def: 'A (monthly) | B (quarterly) | C (yearly)' }),
  F('inventory', 'Warehousing', 'Company', 'qcOnReceipt', 'qc_on_receipt', 'QC Inspection on Receipt', 'check', 'boolean', { def: 'False', rule: 'If true, stock received to Quarantine' }),

  /* 6. Procurement */
  F('procurement', 'Purchasing', 'Company', 'isPurchasable', 'is_purchasable', 'Purchasable', 'check', 'boolean', { def: 'True', rule: 'False hides procurement fields' }),
  F('procurement', 'Purchasing', 'Company', 'purchaseUom', 'purchase_uom', 'Purchase UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', def: 'Base UoM', rule: 'Must have conversion to Base UoM' }),
  F('procurement', 'Purchasing', 'Company', 'primaryVendorId', 'primary_vendor_id', 'Primary Vendor', 'lookup', 'bigint', { list: 'vendor', def: 'Vendor master', rule: 'Must exist in Approved Vendor List' }),
  F('procurement', 'Purchasing', 'Company', 'buyerGroupId', 'buyer_group_id', 'Buyer / Purchasing Group', 'lookup', 'bigint', { list: 'buyerGroup', rule: 'Routes PR for approval' }),
  F('procurement', 'Purchasing', 'Company', 'purchLeadDays', 'purch_lead_days', 'Purchase Lead Time (days)', 'int', 'integer', { min: 0, maxValue: 3650, rule: 'Mandatory if MRP-planned and Buy' }),
  F('procurement', 'Order quantities and price', 'Company', 'purchMoq', 'purch_moq', 'Minimum Order Qty', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, def: '0', rule: 'In Purchase UoM' }),
  F('procurement', 'Order quantities and price', 'Company', 'purchMultiple', 'purch_multiple', 'Order Multiple', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, minExclusive: true, def: '1', rule: '> 0' }),
  F('procurement', 'Order quantities and price', 'Company', 'stdPurchPrice', 'std_purch_price', 'Standard Purchase Price', 'currency', 'numeric(19,4)', { max: 19, scale: 4, min: 0, rule: 'Fallback when no vendor price' }),
  F('procurement', 'Order quantities and price', 'Company', 'purchCurrency', 'purch_currency', 'Purchase Currency', 'select', 'char(3)', { max: 3, list: 'currency', def: 'Company currency', rule: 'Required if price entered' }),
  F('procurement', 'Tax and matching', 'Company', 'purchTaxGroupId', 'purch_tax_group_id', 'Purchase Tax Group', 'select', 'bigint', { list: 'taxGroup', def: 'UAE VAT: Standard 5% | Zero | Exempt', rule: 'Mandatory if purchasable' }),
  F('procurement', 'Tax and matching', 'Company', 'tolOver', 'tol_over', 'Over Delivery Tolerance %', 'percent', 'numeric(5,2)', { max: 5, scale: 2, min: 0, maxValue: 100, def: '0', rule: '0-100' }),
  F('procurement', 'Tax and matching', 'Company', 'tolUnder', 'tol_under', 'Under Delivery Tolerance %', 'percent', 'numeric(5,2)', { max: 5, scale: 2, min: 0, maxValue: 100, def: '0', rule: '0-100' }),
  F('procurement', 'Tax and matching', 'Company', 'matchPolicy', 'match_policy', 'Invoice Matching Policy', 'select', 'varchar(10)', { max: 10, options: MATCH_POLICY, def: '2-way | 3-way | 4-way', rule: 'Default 3-way for stock items' }),

  /* 7. Sales */
  F('sales', 'Selling', 'Company', 'isSellable', 'is_sellable', 'Sellable', 'check', 'boolean', { def: 'True for FG/TRD', rule: 'False hides sales fields' }),
  F('sales', 'Selling', 'Company', 'salesUom', 'sales_uom', 'Sales UoM', 'select', 'varchar(10)', { max: 10, list: 'uom', def: 'Base UoM', rule: 'Must have conversion to Base UoM' }),
  F('sales', 'Selling', 'Company', 'salesChannels', 'sales_channels', 'Sales Channels', 'chips', 'varchar(100)', { max: 100, options: SALES_CHANNELS, def: 'B2B | B2C | POS | eCommerce | Export' }),
  F('sales', 'Selling', 'Company', 'shipSiteId', 'ship_site_id', 'Default Shipping Site', 'lookup', 'bigint', { list: 'site' }),
  F('sales', 'Selling', 'Company', 'atpRuleId', 'atp_rule_id', 'Availability Check Rule', 'select', 'bigint', { list: 'atpRule', def: 'ATP | ATP+Issue margin | None' }),
  F('sales', 'Price and tax', 'Company', 'baseSalesPrice', 'base_sales_price', 'Base Sales Price', 'currency', 'numeric(19,4)', { max: 19, scale: 4, min: 0, rule: 'Mandatory if sellable (price list can override)' }),
  F('sales', 'Price and tax', 'Company', 'salesCurrency', 'sales_currency', 'Sales Currency', 'select', 'char(3)', { max: 3, list: 'currency', def: 'Company currency' }),
  F('sales', 'Price and tax', 'Company', 'salesTaxGroupId', 'sales_tax_group_id', 'Sales Tax Group', 'select', 'bigint', { list: 'taxGroup', def: 'UAE VAT: Standard 5% | Zero | Exempt', rule: 'Mandatory if sellable' }),
  F('sales', 'Price and tax', 'Company', 'priceGroupId', 'price_group_id', 'Price Group', 'lookup', 'bigint', { list: 'priceGroup', rule: 'Links to price lists' }),
  F('sales', 'Price and tax', 'Company', 'discountGroupId', 'discount_group_id', 'Discount Group', 'lookup', 'bigint', { list: 'discountGroup' }),
  F('sales', 'Quantities and returns', 'Company', 'salesMoq', 'sales_moq', 'Min. Sales Qty', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, def: '0' }),
  F('sales', 'Quantities and returns', 'Company', 'salesMultiple', 'sales_multiple', 'Sales Multiple', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, minExclusive: true, def: '1' }),
  F('sales', 'Quantities and returns', 'Company', 'isReturnable', 'is_returnable', 'Returnable', 'check', 'boolean', { def: 'True' }),
  F('sales', 'Quantities and returns', 'Company', 'returnDays', 'return_days', 'Return Window (days)', 'int', 'integer', { min: 0, maxValue: 3650, def: '30' }),
  F('sales', 'Product information', 'Global', 'warrantyMonths', 'warranty_months', 'Warranty (months)', 'int', 'integer', { min: 0, maxValue: 600, def: '0' }),
  F('sales', 'Product information', 'Global', 'salesText', 'sales_text', 'Customer-facing Sales Text', 'textarea', 'varchar(1000)', { max: 1000, rule: 'Translatable; printed on quotes' }),

  /* 8. Manufacturing */
  F('manufacturing', 'Supply', 'Company', 'supplyType', 'supply_type', 'Procurement / Supply Type', 'select', 'varchar(12)', { max: 12, options: SUPPLY_TYPES, def: 'Buy | Make | Both | Subcontract | Transfer', rule: 'Make requires BOM + Route' }),
  F('manufacturing', 'Supply', 'Company', 'mfgType', 'mfg_type', 'Manufacturing Type', 'select', 'varchar(10)', { max: 10, options: MFG_TYPES, def: 'Discrete | Process | Lean | Assembly', rule: 'Process = formula with co/by-products' }),
  F('manufacturing', 'Supply', 'Company', 'defaultBomId', 'default_bom_id', 'Default BOM', 'lookup', 'bigint', { list: 'bom', rule: 'Required if Make; must be approved' }),
  F('manufacturing', 'Supply', 'Company', 'defaultRouteId', 'default_route_id', 'Default Route', 'lookup', 'bigint', { list: 'route', rule: 'Required if Make' }),
  F('manufacturing', 'Production', 'Company', 'prodLeadDays', 'prod_lead_days', 'Production Lead Time (days)', 'int', 'integer', { min: 0, maxValue: 3650, rule: 'Required if MRP-planned and Make' }),
  F('manufacturing', 'Production', 'Company', 'prodSchedulerId', 'prod_scheduler_id', 'Production Scheduler / Pool', 'lookup', 'bigint', { list: 'scheduler' }),
  F('manufacturing', 'Production', 'Company', 'flushPrinciple', 'flush_principle', 'Flushing / Backflush Principle', 'select', 'varchar(12)', { max: 12, options: FLUSHING, def: 'Manual | Start | Finish | Available', rule: 'As component' }),
  F('manufacturing', 'Production', 'Company', 'scrapPct', 'scrap_pct', 'Scrap %', 'percent', 'numeric(5,2)', { max: 5, scale: 2, min: 0, maxValue: 99.99, def: '0', rule: '0-99.99' }),
  F('manufacturing', 'Production', 'Company', 'yieldPct', 'yield_pct', 'Yield %', 'percent', 'numeric(5,2)', { max: 5, scale: 2, min: 0.01, maxValue: 100, def: '100', rule: '0.01-100' }),
  F('manufacturing', 'Production', 'Company', 'isPhantom', 'is_phantom', 'Phantom Item', 'check', 'boolean', { def: 'False', rule: 'Exploded through; never stocked' }),
  F('manufacturing', 'Engineering', 'Global', 'revision', 'revision', 'Engineering Revision', 'text', 'varchar(10)', { max: 10, def: 'A', rule: 'Required when ECM enabled; changes via ECO' }),
  F('manufacturing', 'Production', 'Company', 'cobyRole', 'coby_role', 'Co-/By-product Role', 'select', 'varchar(10)', { max: 10, options: COBY_ROLES, def: 'None | Co-product | By-product', rule: 'Process mfg only' }),

  /* 9. Costing & Planning */
  F('costing', 'Valuation', 'Company', 'valuationMethod', 'valuation_method', 'Inventory Valuation Method', 'select', 'varchar(15)', { max: 15, options: VALUATION, def: 'Standard | Moving Average | FIFO | Weighted Avg', rule: 'IFRS (UAE): LIFO not allowed; locked after transactions' }),
  F('costing', 'Valuation', 'Company', 'postingGroupId', 'posting_group_id', 'Posting Group / Valuation Class', 'select', 'bigint', { list: 'postingGroup', def: 'Per Item Category', rule: 'Determines Inventory/COGS/Revenue GL' }),
  F('costing', 'Valuation', 'Company', 'costGroupId', 'cost_group_id', 'Costing Group / Overhead', 'lookup', 'bigint', { list: 'costGroup', rule: 'For roll-up and overhead absorption' }),
  F('costing', 'Valuation', 'Company', 'profitCenterId', 'profit_center_id', 'Profit Center', 'lookup', 'bigint', { list: 'profitCenter' }),
  F('costing', 'Costs', 'Company', 'standardCost', 'standard_cost', 'Standard Cost', 'currency', 'numeric(19,6)', { max: 19, scale: 6, min: 0, rule: 'Required if Standard; changes only via cost roll-up' }),
  F('costing', 'Costs', 'Company', 'avgCost', 'avg_cost', 'Current Average Cost', 'readonly', 'numeric(19,6)', { max: 19, scale: 6, def: 'System', rule: 'Computed by costing engine' }),
  F('costing', 'Costs', 'Company', 'lastPurchCost', 'last_purch_cost', 'Last Purchase Cost', 'readonly', 'numeric(19,6)', { max: 19, scale: 6, def: 'System', rule: 'Updated on GRN' }),
  F('costing', 'Costs', 'Company', 'costingLotSize', 'costing_lot_size', 'Costing Lot Size', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, minExclusive: true, def: '1', rule: '> 0' }),
  F('costing', 'Planning', 'Company', 'planningMethod', 'planning_method', 'Planning Method', 'select', 'varchar(15)', { max: 15, options: PLANNING, def: 'MRP | Reorder Point | Min-Max | Forecast | None', rule: 'Mandatory if stocked' }),
  F('costing', 'Planning', 'Company', 'plannerId', 'planner_id', 'Planner (MRP Controller)', 'lookup', 'bigint', { list: 'planner', rule: 'Required if planned' }),
  F('costing', 'Planning', 'Company', 'safetyStock', 'safety_stock', 'Safety Stock', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, def: '0', rule: 'In Base UoM' }),
  F('costing', 'Planning', 'Company', 'reorderPoint', 'reorder_point', 'Reorder Point / Min Qty', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Required if Reorder Point or Min-Max' }),
  F('costing', 'Planning', 'Company', 'maxQty', 'max_qty', 'Max Qty', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, rule: 'Required if Min-Max; Max > Min' }),
  F('costing', 'Planning', 'Company', 'fixedOrderQty', 'fixed_order_qty', 'Fixed Order Qty', 'decimal', 'numeric(18,4)', { max: 18, scale: 4, min: 0, minExclusive: true, rule: 'Optional: planned orders use this quantity when set' }),

  /* 10. Lifecycle & Workflow */
  F('lifecycle', 'Status', 'Global', 'lifecycleStatus', 'lifecycle_status', 'Lifecycle Status', 'status', 'varchar(15)', { max: 15, options: LIFECYCLE, def: 'Draft > In Review > Active > Blocked > Phase-Out > Obsolete > Archived', rule: 'Changed only via workflow; controls allowed transactions' }),
  F('lifecycle', 'Company status', 'Company', 'companyStatus', 'company_status', 'Company Status', 'select', 'varchar(25)', { max: 25, options: COMPANY_STATUS, def: 'Inherit | Blocked for purchase | Blocked for sales | Blocked for production', rule: 'Cannot be less restrictive than global' }),
  F('lifecycle', 'Status', 'Global', 'statusEffDate', 'status_eff_date', 'Status Effective Date', 'date', 'date', { def: 'Today', rule: 'Future-dated changes via scheduler' }),
  F('lifecycle', 'Status', 'Global', 'changeReason', 'change_reason', 'Change Reason', 'textarea', 'varchar(500)', { max: 500, rule: 'Mandatory on reject or change' }),
  F('lifecycle', 'Status', 'Global', 'replacedById', 'replaced_by_id', 'Replaced By Product', 'lookup', 'bigint', { list: 'product', rule: 'Required when Phase-Out/Obsolete if successor exists' }),
  F('lifecycle', 'Effectivity and version', 'Global', 'effFrom', 'eff_from', 'Effective From', 'date', 'date', { def: 'Today', rule: 'From ≤ To' }),
  F('lifecycle', 'Effectivity and version', 'Global', 'effTo', 'eff_to', 'Effective To', 'date', 'date', { def: 'Null', rule: 'From ≤ To' }),
  F('lifecycle', 'Effectivity and version', 'Global', 'versionNo', 'version_no', 'Version No.', 'readonly', 'integer', { def: '1', rule: 'Incremented on each approved change' }),
  F('lifecycle', 'Effectivity and version', 'Global', 'completenessPct', 'completeness_pct', 'Data Completeness %', 'progress', 'numeric(5,2)', { max: 5, scale: 2, def: 'Computed', rule: 'Must be 100% of mandatory fields before submit' }),
  F('lifecycle', 'Audit', 'Global', 'createdBy', 'created_by', 'Created By', 'readonly', 'text', { def: 'System', rule: 'Immutable' }),
  F('lifecycle', 'Audit', 'Global', 'createdAt', 'created_at', 'Created On', 'datetime', 'timestamptz', { def: 'System', rule: 'Immutable' }),
  F('lifecycle', 'Audit', 'Global', 'modifiedBy', 'modified_by', 'Modified By', 'readonly', 'text', { def: 'System', rule: 'Concurrency token (row version)' }),
  F('lifecycle', 'Audit', 'Global', 'modifiedAt', 'modified_at', 'Modified On', 'datetime', 'timestamptz', { def: 'System', rule: 'Concurrency token (row version)' }),
  F('lifecycle', 'Audit', 'Global', 'firstTransactionAt', 'first_transaction_at', 'First Stock Transaction', 'datetime', 'timestamptz', { def: 'System', rule: 'Locks product number, base UoM, tracking and valuation' }),
];
export const FIELD_MAP = new Map(FIELDS.map((f) => [f.key, f]));
export const COMPANY_KEYS = new Set(FIELDS.filter((f) => f.level === 'Company').map((f) => f.key));
export const fieldsOf = (s: SectionId) => FIELDS.filter((f) => f.section === s && f.kind !== 'hidden');

/* ---------------- Child grids ---------------- */
export interface GridCol {
  key: string; col: string; label: string; kind: 'text' | 'select' | 'lookup' | 'int' | 'decimal' | 'currency' | 'date' | 'check' | 'gtin' | 'readonly';
  sql: string; max?: number; scale?: number; list?: FieldDef['list']; options?: readonly string[]; width?: number; level?: Level;
}
export interface GridDef {
  key: 'certs' | 'uomConv' | 'packLevels' | 'dimValues' | 'variants' | 'vendors' | 'docs' | 'attributes';
  table: string; label: string; section: SectionId; level: Level; control: string; def?: string; rule?: string; cols: GridCol[];
}
export const GRIDS: GridDef[] = [
  { key: 'attributes', table: 'product_attribute', label: 'Dynamic Attributes', section: 'classification', level: 'Global', control: 'Dynamic grid', def: 'Per template', rule: 'Required attributes enforced by template',
    cols: [{ key: 'attrCode', col: 'attr_code', label: 'Attribute', kind: 'text', sql: 'varchar(40)' }, { key: 'value', col: 'value', label: 'Value', kind: 'text', sql: 'varchar(200)' }] },
  { key: 'certs', table: 'product_cert', label: 'Compliance Certificates', section: 'classification', level: 'Global', control: 'Grid + attach', def: 'Halal, ESMA, CE, RoHS…', rule: 'Expiry date alerts',
    cols: [
      { key: 'certType', col: 'cert_type', label: 'Certificate', kind: 'select', sql: 'varchar(20)', options: CERT_TYPES, width: 120 },
      { key: 'certNo', col: 'cert_no', label: 'Number', kind: 'text', sql: 'varchar(60)', max: 60 },
      { key: 'issuer', col: 'issuer', label: 'Issued by', kind: 'text', sql: 'varchar(120)', max: 120 },
      { key: 'validFrom', col: 'valid_from', label: 'Valid from', kind: 'date', sql: 'date', width: 140 },
      { key: 'expiry', col: 'expiry_date', label: 'Expires', kind: 'date', sql: 'date', width: 140 },
      { key: 'docId', col: 'doc_id', label: 'Attachment', kind: 'select', sql: 'text', width: 160 },
    ] },
  { key: 'uomConv', table: 'product_uom_conv', label: 'UoM Conversions', section: 'units', level: 'Global', control: 'Editable grid', rule: 'Required for every UoM used in Purchase/Sales/Packing',
    cols: [
      { key: 'fromUom', col: 'from_uom', label: 'From UoM', kind: 'select', sql: 'varchar(10)', list: 'uom', width: 120 },
      { key: 'factor', col: 'factor', label: 'Factor', kind: 'decimal', sql: 'numeric(18,6)', scale: 6, width: 140 },
      { key: 'toUom', col: 'to_uom', label: 'To UoM', kind: 'select', sql: 'varchar(10)', list: 'uom', width: 120 },
    ] },
  { key: 'packLevels', table: 'product_pack_level', label: 'Packaging Hierarchy', section: 'units', level: 'Global', control: 'Editable grid', def: 'Each > Inner > Case > Pallet', rule: 'Each level GTIN unique',
    cols: [
      { key: 'level', col: 'level', label: 'Level', kind: 'select', sql: 'varchar(10)', options: PACK_LEVELS, width: 100 },
      { key: 'uom', col: 'uom', label: 'UoM', kind: 'select', sql: 'varchar(10)', list: 'uom', width: 96 },
      { key: 'qty', col: 'qty', label: 'Qty (base)', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 110 },
      { key: 'gtin', col: 'gtin', label: 'GTIN', kind: 'gtin', sql: 'varchar(14)', max: 14, width: 150 },
      { key: 'length', col: 'length', label: 'L', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 80 },
      { key: 'width', col: 'width', label: 'W', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 80 },
      { key: 'height', col: 'height', label: 'H', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 80 },
    ] },
  { key: 'dimValues', table: 'variant_dim_value', label: 'Allowed Dimension Values', section: 'variants', level: 'Global', control: 'Matrix grid', def: 'Per dimension', rule: 'Only allowed values can create variants',
    cols: [
      { key: 'dimension', col: 'dimension', label: 'Dimension', kind: 'text', sql: 'varchar(10)' },
      { key: 'value', col: 'value_code', label: 'Value', kind: 'text', sql: 'varchar(10)' },
      { key: 'allowed', col: 'allowed', label: 'Allowed', kind: 'check', sql: 'boolean' },
    ] },
  { key: 'variants', table: 'product_variant', label: 'Variants', section: 'variants', level: 'Global', control: 'Generated grid', rule: 'Variant Number unique and immutable; GTIN unique; status no more active than master',
    cols: [
      { key: 'variantCode', col: 'variant_code', label: 'Variant Number', kind: 'readonly', sql: 'varchar(60)', max: 60, width: 170 },
      { key: 'variantName', col: 'variant_name', label: 'Variant Name', kind: 'text', sql: 'varchar(150)', max: 150, width: 220 },
      { key: 'variantGtin', col: 'variant_gtin', label: 'Variant GTIN', kind: 'gtin', sql: 'varchar(14)', max: 14, width: 150 },
      { key: 'variantStatus', col: 'variant_status', label: 'Variant Status', kind: 'select', sql: 'varchar(15)', options: VARIANT_STATUS, width: 120 },
      { key: 'variantPriceAdj', col: 'variant_price_adj', label: 'Price Adjustment', kind: 'currency', sql: 'numeric(19,4)', scale: 4, width: 120, level: 'Company' },
      { key: 'variantWeight', col: 'variant_weight', label: 'Weight Override', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 110 },
    ] },
  { key: 'vendors', table: 'product_vendor', label: 'Approved Vendor List', section: 'procurement', level: 'Company', control: 'Editable grid', rule: 'Validity date overlap check',
    cols: [
      { key: 'vendorId', col: 'vendor_id', label: 'Vendor', kind: 'lookup', sql: 'bigint', list: 'vendor', width: 190 },
      { key: 'vendorItem', col: 'vendor_item', label: 'Vendor item', kind: 'text', sql: 'varchar(60)', max: 60, width: 120 },
      { key: 'leadTime', col: 'lead_time', label: 'Lead time (d)', kind: 'int', sql: 'integer', width: 90 },
      { key: 'moq', col: 'moq', label: 'MOQ', kind: 'decimal', sql: 'numeric(18,4)', scale: 4, width: 90 },
      { key: 'price', col: 'price', label: 'Price', kind: 'currency', sql: 'numeric(19,4)', scale: 4, width: 100 },
      { key: 'ccy', col: 'ccy', label: 'Ccy', kind: 'select', sql: 'char(3)', list: 'currency', width: 76 },
      { key: 'validFrom', col: 'valid_from', label: 'Valid from', kind: 'date', sql: 'date', width: 136 },
      { key: 'validTo', col: 'valid_to', label: 'Valid to', kind: 'date', sql: 'date', width: 136 },
      { key: 'priority', col: 'priority', label: 'Priority', kind: 'int', sql: 'integer', width: 72 },
    ] },
  { key: 'docs', table: 'product_doc', label: 'Attachments', section: 'lifecycle', level: 'Global', control: 'Drag & drop', def: 'Spec sheet, MSDS/SDS, Certificate, Image', rule: 'Virus scan; versioned',
    cols: [
      { key: 'docType', col: 'doc_type', label: 'Type', kind: 'select', sql: 'varchar(20)', options: DOC_TYPES },
      { key: 'fileName', col: 'file_name', label: 'File', kind: 'readonly', sql: 'varchar(200)' },
      { key: 'version', col: 'version', label: 'Version', kind: 'readonly', sql: 'integer' },
      { key: 'scanStatus', col: 'scan_status', label: 'Virus scan', kind: 'readonly', sql: 'varchar(10)' },
    ] },
];
export const gridsOf = (s: SectionId) => GRIDS.filter((g) => g.section === s);

/* ---------------- Limits ---------------- */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const DOC_MAX_BYTES = 10 * 1024 * 1024;
export const DOC_TYPES_ALLOWED = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];

/* ---------------- Access helpers ---------------- */
type Bag = Record<string, unknown>;
/** A field's value. */
export function getVal(d: ReleasedProduct, key: string): unknown { return (d as unknown as Bag)[key]; }
export function setVal(d: ReleasedProduct, key: string, v: unknown) { (d as unknown as Bag)[key] = v; }

/* ---------------- Defaults ---------------- */
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const deriveSearchName = (name: string) => name.trim().replace(/\s+/g, ' ').slice(0, 40);
const posting = (cat: string) => POSTING_GROUPS.find((p) => p.code === ITEM_CATEGORY_MAP.get(cat)?.postingGroup)?.id ?? null;

/** Company defaults for stock, planning, production and costing. */
function companyOps(service: boolean) {
  return {
    abcClass: '', pickingStrategy: 'FIFO', defaultWhId: null, defaultLocId: null, cycleCountClass: 'C (yearly)', qcOnReceipt: false,
    purchLeadDays: null, atpRuleId: ATP_RULES[0].id, supplyType: 'Buy', mfgType: 'Discrete', defaultBomId: null, defaultRouteId: null,
    prodLeadDays: null, prodSchedulerId: null, flushPrinciple: 'Manual', scrapPct: 0, yieldPct: 100, isPhantom: false, cobyRole: 'None',
    standardCost: null, avgCost: null, lastPurchCost: null, costingLotSize: 1,
    planningMethod: service ? 'None' : 'Reorder Point', plannerId: null, safetyStock: 0, reorderPoint: null, maxQty: null, fixedOrderQty: null,
    companyStatus: 'Inherit',
  };
}

/** A new product for a company, with the specification's defaults. */
export function blankProduct(company: string, today: Date, owner = company): ReleasedProduct {
  const c = companyFacts(company);
  const d: ReleasedProduct = {
    productId: null, productCode: '', productName: '', searchName: '', longDescription: '', productType: 'Item', productSubtype: 'Product',
    itemCategoryCode: '', brandId: null, manufacturerId: null, mfrPartNo: '', primaryGtin: '', legacyCode: '', imageRef: '', ownerCompanyId: owner,
    categoryId: null, procCategoryId: null, salesCategoryId: null, attributeSetId: null, attributes: {}, hsCode: '', originCountry: '',
    isHazardous: false, unNumber: '', certs: [], tags: '',
    baseUom: 'EA', uomConv: [], isCatchWeight: false, secondaryUom: '', netWeight: null, grossWeight: null, weightUom: 'KG',
    length: null, width: null, height: null, dimensionUom: 'CM', volume: null, volumeOverride: false, volumeUom: 'M3', packLevels: [],
    tempMin: null, tempMax: null,
    isVariantMaster: false, variantTech: 'Predefined', variantDimGroupId: null, dimValues: [], variantNameRule: '{Name} - {Color} - {Size}',
    variants: [], configModelId: null,
    isStocked: true, storageDimGroupId: null, isBatchTracked: false, serialControl: 'None', batchSeqId: null, shelfLifeDays: null,
    minRemShelfDays: null, allowNegative: false,
    isPurchasable: true, purchaseUom: 'EA', primaryVendorId: null, vendors: [], buyerGroupId: null, purchMoq: 0, purchMultiple: 1,
    stdPurchPrice: null, purchCurrency: c.currency, purchTaxGroupId: TAX_GROUPS[0].id, tolOver: 0, tolUnder: 0, matchPolicy: '3-way',
    isSellable: false, salesUom: 'EA', baseSalesPrice: null, salesCurrency: c.currency, salesTaxGroupId: TAX_GROUPS[0].id, priceGroupId: null,
    discountGroupId: null, salesMoq: 0, salesMultiple: 1, shipSiteId: sitesOf(company)[0]?.id ?? null, salesChannels: ['B2B'],
    isReturnable: true, returnDays: 30, warrantyMonths: 0, salesText: '',
    revision: 'A',
    valuationMethod: 'Moving Average', postingGroupId: null, costGroupId: null, profitCenterId: null,
    lifecycleStatus: 'Draft', statusEffDate: iso(today), changeReason: '', replacedById: null, effFrom: iso(today), effTo: '', versionNo: 1,
    completenessPct: 0, createdBy: '', createdAt: '', modifiedBy: '', modifiedAt: '', docs: [],
    scheduledStatus: '', scheduledOn: '', submittedBy: '', firstTransactionAt: '',
    ...companyOps(false),
    company, releasedTo: [company],
  };
  return d;
}

/**
 * Defaults that follow the Item Category and Product Type on a product that hasn't been saved yet:
 * posting group, sellable, stocked, matching policy and planning.
 */
export function applyCategoryDefaults(d: ReleasedProduct) {
  const cat = ITEM_CATEGORY_MAP.get(d.itemCategoryCode);
  if (cat?.service) d.productType = 'Service';
  const service = d.productType === 'Service';
  if (cat) { d.postingGroupId = posting(cat.code); d.isSellable = cat.sellable; }
  d.isStocked = !service;
  d.matchPolicy = service ? '2-way' : '3-way';
  if (service) { d.planningMethod = 'None'; d.supplyType = 'Buy'; }
  if (service) { d.isBatchTracked = false; d.serialControl = 'None'; d.storageDimGroupId = null; }
}

/** Number prefix for an Item Category, e.g. FG → FG-000013. */
export const numberPrefix = (cat: string) => ITEM_CATEGORY_MAP.get(cat)?.prefix ?? cat;
export const formatNumber = (cat: string, n: number) => `${numberPrefix(cat)}-${String(n).padStart(6, '0')}`;

/** Volume from L × W × H, converted from the dimension UoM to the volume UoM. */
export function calcVolume(d: Pick<ReleasedProduct, 'length' | 'width' | 'height' | 'dimensionUom' | 'volumeUom'>, uomToBase: (c: string) => number): number | null {
  if (d.length == null || d.width == null || d.height == null) return null;
  const l = uomToBase(d.dimensionUom);
  const v = uomToBase(d.volumeUom);
  if (!l || !v) return null;
  const m3 = d.length * l * d.width * l * d.height * l;
  return Math.round((m3 / v) * 1e6) / 1e6;
}

/** Variant number from the master number and its dimension value codes, e.g. FG-000020-L-NVY. */
export const variantCode = (code: string, dims: Partial<Record<VariantDimension, string>>, order: VariantDimension[]) =>
  [code || 'NEW', ...order.map((k) => dims[k]).filter(Boolean)].join('-');
/** Variant name from the naming rule, e.g. "{Name} - {Color} - {Size}" → "Work vest - Navy - L". */
export function variantName(rule: string, name: string, dims: Partial<Record<VariantDimension, string>>): string {
  return rule.replace(/\{(\w+)\}/g, (_m, t: string) => {
    if (t === 'Name') return name;
    const dim = t as VariantDimension;
    const code = dims[dim];
    return code ? DIMENSION_VALUES[dim]?.find(([c]) => c === code)?.[1] ?? code : '';
  }).replace(/(\s-\s)+$/g, '').replace(/\s-\s(\s-\s)+/g, ' - ').trim();
}

/** Item Category for a Global Products category, used when releasing a global product for the first time. */
export const ITEM_CATEGORY_FOR: Record<string, string> = {
  'Raw materials': 'RM', Electrical: 'TRD', 'Mechanical spares': 'SPARE', Packaging: 'PKG', 'Safety & PPE': 'TRD', Consumables: 'CONS', 'Finished goods': 'FG',
};

/** The company list shown to people: code and name. */
export const COMPANY_OPTIONS = COMPANIES.map((c) => ({ code: c.code, name: c.name }));
export { CURRENCIES };
export { lookupId };

/**
 * The product as released to another company: global base details carry over; price, tax, stock, purchasing,
 * planning and costing start from the new company's defaults, keeping only how the product is handled
 * (stocked, purchasable, sellable, tracking, units, valuation).
 */
export function releaseCopy(src: ReleasedProduct, to: string, today: Date): ReleasedProduct {
  const fresh = blankProduct(to, today, src.ownerCompanyId);
  const out = structuredClone(src) as unknown as Bag;
  const keep = new Set(['isStocked', 'storageDimGroupId', 'isBatchTracked', 'serialControl', 'batchSeqId', 'isPurchasable', 'purchaseUom', 'isSellable', 'salesUom',
    'salesChannels', 'matchPolicy', 'isReturnable', 'returnDays', 'valuationMethod', 'postingGroupId', 'pickingStrategy', 'cycleCountClass', 'mfgType',
    'flushPrinciple', 'isPhantom', 'cobyRole', 'costingLotSize']);
  for (const k of COMPANY_KEYS) if (!keep.has(k)) out[k] = (fresh as unknown as Bag)[k];
  if (src.isStocked) out['planningMethod'] = 'Reorder Point';
  out['company'] = to;
  out['vendors'] = [];
  for (const v of (out['variants'] as VariantRow[])) v.variantPriceAdj = 0;
  return out as unknown as ReleasedProduct;
}
