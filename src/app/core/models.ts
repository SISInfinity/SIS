/**
 * Infinity — core domain model.
 *
 * The application is metadata-driven: every module declares its pages
 * (entities), each page declares its columns, and the shell, grids, forms,
 * search index and AI insight engine all read from that single registry.
 * Adding an entity is a registry change, not a new component.
 */

export type FieldType = 'id' | 'text' | 'date' | 'money' | 'number' | 'percent' | 'status' | 'bool';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** How sample values are produced for a column by the mock data layer. */
export type GenSpec =
  | { k: 'seq'; prefix: string; start?: number; pad?: number }
  | { k: 'pool'; pool: string | readonly string[] }
  | { k: 'cycle'; pool: readonly string[] }
  | { k: 'date'; from: number; to: number }
  | { k: 'range'; min: number; max: number; dp?: number }
  | { k: 'status'; options: readonly string[]; weights?: readonly number[] }
  | { k: 'pattern'; fmt: string }
  | { k: 'bool'; p?: number }
  | { k: 'derived' };

export interface ColumnDef {
  key: string;
  label: string;
  type: FieldType;
  gen: GenSpec;
  /** Default grid width in px. */
  width?: number;
  required?: boolean;
  /** Form section; columns without one fall into "General". */
  section?: string;
  /** Hidden in the grid by default (still available in the form). */
  hidden?: boolean;
  /** Read-only in forms (ids and computed values). */
  readonly?: boolean;
  /** Allowed values for status / select fields (taken from gen when omitted). */
  options?: readonly string[];
}

export type Row = Record<string, string | number | boolean> & { _id: string };

export interface PageDef {
  id: string;
  name: string;
  /** Singular noun used in actions: "New vendor invoice". */
  noun: string;
  /** Menu the page sits under in the module's navigation (e.g. "Transactions", or a module-specific menu). */
  group: string;
  /** Optional sub-menu inside the menu, e.g. "Dimension" under Setup. */
  subgroup?: string;
  /** List newest records first (defaults to true for "Transactions"). */
  newestFirst?: boolean;
  /** Icon shown beside the page in the module menu (defaults by menu). */
  icon?: string;
  /** Other menus the same page also appears under. */
  alsoIn?: readonly string[];
  /** Set to false to leave the page out of the module menu; it stays reachable from links, search and action panes. */
  inMenu?: boolean;
  columns: ColumnDef[];
  count: number;
  /** Column that names a record in titles, search results and breadcrumbs. */
  titleKey: string;
  /** List uses the advanced grid: column header menus to sort, filter and group, filter chips, totals, frozen first column. */
  advancedGrid?: boolean;
  /** Related grids shown on the record page, e.g. a product's released companies or BOM lines. */
  related?: readonly RelatedGrid[];
  /** Tabbed command ribbon shown above the list and the record form. */
  actionPane?: readonly PaneTab[];
  /** Fields summarised in the record header strip, in order (keys of `columns`). */
  headerFields?: readonly string[];
  /** Post-processing hook to keep generated fields consistent (due dates, values, overdue status). */
  derive?: (row: Row, rng: () => number, i: number) => void;
  /**
   * A filtered view of another page in the same module (e.g. Draft purchase orders): it shows that page's
   * records with the given statuses and/or where `mine` (a field) is the signed-in user, and opens, saves
   * and deletes them there. Views keep no records of their own.
   */
  view?: { page: string; status?: readonly string[]; mine?: string };
}

/** A command in a page's action pane. */
export interface PaneAction {
  label: string;
  icon: string;
  /** Open another page of the same module, e.g. 'bom-mapping'. */
  go?: string;
  /** Run a command by id: built-in (new, edit, delete, save, close, refresh, export) or page-specific (release). */
  run?: string;
  /** Needs records to act on: the selected rows on a list, the open record on a form. */
  needsRecord?: boolean;
  /** Needs exactly one selected record (e.g. Open). */
  single?: boolean;
  /** Changes data, so it is hidden from people who can only view the page. */
  changes?: boolean;
  /** Show on the list only or the record only; both when omitted. */
  on?: 'list' | 'record';
  /** Highlight as the main command. */
  primary?: boolean;
  /** Destructive command. */
  danger?: boolean;
}
export interface PaneGroup { name: string; actions: readonly PaneAction[]; }
export interface PaneTab { name: string; groups: readonly PaneGroup[]; }

/** Rows from another page that belong to this record: `page` rows whose `key` equals this record's `match` field. */
export interface RelatedGrid {
  title: string;
  page: string;
  key: string;
  match: string;
  /** Columns of the related page to leave out (usually the one that repeats this record). */
  omit?: readonly string[];
}

export interface KpiDef {
  label: string;
  page: string;
  agg: 'count' | 'sum' | 'avg';
  field?: string;
  where?: { field: string; in: readonly string[] };
  fmt: 'money' | 'number' | 'percent';
  /** Whether a higher value is good (drives the delta colouring). */
  goodWhen?: 'up' | 'down';
}

export interface WorkspaceDef {
  name: string;
  kpis: KpiDef[];
  trend: { page: string; date: string; value: string; label: string };
  breakdown: { page: string; field: string; label: string };
  actions: { page: string; field: string; in: readonly string[]; label: string };
}

export interface ModuleDef {
  id: string;
  name: string;
  icon: string;
  summary: string;
  pages: PageDef[];
  /** Menu names in display order. Defaults to Transactions, Masters, Inquiries, Setup. */
  menus?: readonly string[];
  /** Modules without a workspace open straight into their first page. */
  workspace?: WorkspaceDef;
}

export interface Destination {
  /** Stable key, e.g. "page:ap/vendors" or "ws:gl". */
  key: string;
  label: string;
  context: string;
  route: string[];
  icon: string;
}
