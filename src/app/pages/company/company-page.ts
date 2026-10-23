import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import {
  COMPANY_TYPES, CONTACT_TYPES, COUNTRY_DEFAULTS, COUNTRY_OPTIONS, CURRENCY_OPTIONS, CompanyDetail, CompanyService, LANGUAGE_OPTIONS,
  PURPOSE_OPTIONS, SEQUENCE_DOCUMENTS, TIMEZONE_OPTIONS, VAT_TYPES, standardSequences,
} from '../../core/company.service';
import { DataService } from '../../core/data.service';
import { PermissionsService } from '../../core/permissions.service';
import { MODULE_MAP, TODAY, findPage } from '../../core/registry';
import { pageTrail } from '../../core/breadcrumb.service';
import { Row } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { WorkbenchService, destinationFor } from '../../core/workbench.service';
import { fmtDate } from '../../core/format';
import { IconComponent } from '../../shared/icon';
import { PageHeaderComponent } from '../../shared/page-header';
import { StatusPillComponent } from '../../shared/status-pill';
import { CompanyFieldComponent } from './company-field';

export type SectionId = 'general' | 'address' | 'contacts' | 'registration' | 'tax' | 'bank' | 'trade' | 'sequences' | 'branding';
type Rule = 'required' | 'creation' | 'conditional' | 'optional';

/** Sections and their requirement rule, in form order. */
const SECTIONS: { id: SectionId; title: string; rule: Rule }[] = [
  { id: 'general', title: 'General', rule: 'required' },
  { id: 'address', title: 'Legal address', rule: 'creation' },
  { id: 'contacts', title: 'Contact details', rule: 'creation' },
  { id: 'registration', title: 'Company registration numbers', rule: 'conditional' },
  { id: 'tax', title: 'Tax registration number', rule: 'conditional' },
  { id: 'bank', title: 'Bank accounts', rule: 'creation' },
  { id: 'trade', title: 'Foreign trade and logistics', rule: 'optional' },
  { id: 'sequences', title: 'Number sequences', rule: 'creation' },
  { id: 'branding', title: 'Branding', rule: 'optional' },
];
/** Which section each validation message belongs to (prefix of the error key). */
const ERROR_SECTION: Record<string, SectionId> = {
  id: 'general', name: 'general', companyType: 'general', country: 'general',
  addr: 'address', contact: 'contacts', tradeLicense: 'registration', licenseExpiry: 'registration',
  trn: 'tax', taxRegisteredOn: 'tax', bank: 'bank', seq: 'sequences', branding: 'branding',
};
const MOD = 'system-administration';
const PAGE = 'companies';
/** Upload limits per image. The banner is a wide strip used on document headers and the company profile. */
const IMAGE_RULES = {
  logo: { label: 'logo', maxBytes: 300 * 1024, maxText: '300 KB' },
  banner: { label: 'banner', maxBytes: 1024 * 1024, maxText: '1 MB' },
} as const;
export type BrandImage = keyof typeof IMAGE_RULES;

/**
 * Company (legal entity) — list and details, with creation rules:
 *  - Required: company code (up to 5 characters), name, company type, country.
 *  - Optional at creation: legal address, contact details, bank accounts, number sequences.
 *  - Conditional: registration numbers (required to set the company Active),
 *    tax registration number (required when registered for VAT).
 *  - Optional: parent company, foreign trade and logistics, branding.
 * New companies start Inactive, so they can be saved with only the required fields.
 */
@Component({
  selector: 'inf-company-page',
  imports: [IconComponent, PageHeaderComponent, StatusPillComponent, CompanyFieldComponent],
  templateUrl: './company-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
})
export class CompanyPage {
  readonly recordId = input<string | undefined>();

  private data = inject(DataService);
  protected companies = inject(CompanyService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private titleSvc = inject(Title);
  private wb = inject(WorkbenchService);
  private session = inject(SessionService);
  private perms = inject(PermissionsService);
  /** Companies are a major change: only a Super Admin can create, edit or delete them. */
  protected canChange = computed(() => this.perms.canChange(MOD, PAGE));

  protected readonly sections = SECTIONS;
  protected readonly countries = COUNTRY_OPTIONS;
  protected readonly currencies = CURRENCY_OPTIONS;
  protected readonly languages = LANGUAGE_OPTIONS;
  protected readonly timeZones = TIMEZONE_OPTIONS;
  protected readonly companyTypeOptions = ['', ...COMPANY_TYPES];
  protected readonly purposes = PURPOSE_OPTIONS;
  protected readonly contactTypes = CONTACT_TYPES;
  protected readonly vatTypes = VAT_TYPES;
  protected readonly sequenceDocs = SEQUENCE_DOCUMENTS;
  protected readonly statuses = ['Active', 'Inactive'];
  protected readonly calendars = ['Calendar year', 'April to March', 'July to June'];
  protected readonly periods = ['Monthly', 'Quarterly'];
  protected readonly incoterms = ['', 'EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP'];

  protected rows = signal<Row[]>([]);
  protected loading = signal(true);
  protected filter = signal('');
  protected draft = signal<CompanyDetail | null>(null);
  protected original = signal('');
  protected editing = signal(false);
  protected isNew = signal(false);
  protected saving = signal(false);
  protected submitted = signal(false);
  protected open = signal<Set<SectionId>>(new Set(['general', 'address', 'contacts']));
  protected pending = signal<string | null>(null);
  protected tick = signal(0);

  protected parents = computed(() => ['', ...this.rows().map((r) => String(r['id'])).filter((id) => id !== this.draft()?.id)]);
  protected filtered = computed(() => {
    const q = this.filter().trim().toLowerCase();
    return q ? this.rows().filter((r) => `${r['id']} ${r['name']} ${r['country']}`.toLowerCase().includes(q)) : this.rows();
  });
  protected selectedId = computed(() => this.recordId() ?? String(this.rows()[0]?.['id'] ?? ''));
  protected dirty = computed(() => { this.tick(); const d = this.draft(); return !!d && this.editing() && JSON.stringify(d) !== this.original(); });
  protected allOpen = computed(() => this.open().size === SECTIONS.length);
  protected dest = computed(() => destinationFor(['m', MOD, PAGE]));
  protected crumbs = computed(() => [
    // Opened from the menu, the trail ends at Company; a chosen company or a new one adds a last step.
    ...pageTrail(MODULE_MAP.get(MOD)!, findPage(MOD, PAGE), this.isNew() || !!this.recordId()),
    ...(this.isNew() ? [{ label: 'New' }] : this.recordId() && this.draft() ? [{ label: this.draft()!.id }] : []),
  ]);

  /* ---------------- conditions ---------------- */
  /** Registration numbers become required once the company is Active. */
  protected needsRegistration = computed(() => { this.tick(); return this.draft()?.status === 'Active'; });
  /** A tax registration number is required once the company is registered for VAT. */
  protected needsTrn = computed(() => { this.tick(); return (this.draft()?.vatGroup ?? 'Not registered') !== 'Not registered'; });

  ruleLabel(s: { id: SectionId; rule: Rule }): string {
    if (s.rule === 'required') return 'Required';
    if (s.rule === 'optional') return 'Optional';
    if (s.rule === 'creation') return 'Optional at creation';
    if (s.id === 'registration') return this.needsRegistration() ? 'Required for Active' : 'Required to activate';
    return this.needsTrn() ? 'Required, VAT registered' : 'Required if VAT registered';
  }
  ruleActive(s: { id: SectionId; rule: Rule }): boolean {
    return s.rule === 'required' || (s.id === 'registration' && this.needsRegistration()) || (s.id === 'tax' && this.needsTrn());
  }
  ruleHint(s: { id: SectionId; rule: Rule }): string {
    switch (s.id) {
      case 'general': return 'Company code, name, company type and country are required.';
      case 'registration': return 'Needed before the company can be set to Active.';
      case 'tax': return 'Needed when the company is registered for VAT.';
      default: return s.rule === 'creation' ? 'You can add this after the company is created.' : 'Optional.';
    }
  }

  /** TRN format by country. */
  private trnRule(country: string): { test: (v: string) => boolean; message: string; max: number } {
    if (country === 'Oman') return { test: (v) => /^OM\d{10}$/.test(v), message: 'Oman VAT numbers are OM followed by 10 digits.', max: 12 };
    if (['United Arab Emirates', 'Saudi Arabia', 'Bahrain'].includes(country)) return { test: (v) => /^\d{15}$/.test(v), message: 'Tax registration numbers have 15 digits.', max: 15 };
    return { test: (v) => v.length >= 6, message: 'Enter the tax number issued by the tax authority.', max: 20 };
  }
  protected trnMax = computed(() => { this.tick(); return this.trnRule(this.draft()?.country ?? '').max; });

  protected errors = computed(() => {
    this.tick();
    const d = this.draft();
    const e: Record<string, string> = {};
    if (!d) return e;
    // Required
    if (!d.id) e['id'] = 'Company code is required.';
    else if (!/^[A-Z0-9]{1,5}$/.test(d.id)) e['id'] = 'Use up to 5 capital letters or digits, for example AE03.';
    else if (this.isNew() && this.rows().some((r) => r['id'] === d.id)) e['id'] = `Company ${d.id} already exists.`;
    if (!d.name.trim()) e['name'] = 'Name is required.';
    if (!d.companyType) e['companyType'] = 'Choose the company type.';
    if (!d.country) e['country'] = 'Country is required.';
    // Conditional: registration numbers for an Active company
    if (d.status === 'Active') {
      if (!d.tradeLicense.trim()) e['tradeLicense'] = 'Add the trade license number before setting the company to Active.';
      if (!d.licenseExpiry) e['licenseExpiry'] = 'Add the license expiry date before setting the company to Active.';
      else if (new Date(d.licenseExpiry + 'T00:00:00') < TODAY) e['licenseExpiry'] = `The license expired on ${fmtDate(d.licenseExpiry)}. Renew it before setting the company to Active.`;
    }
    // Conditional: TRN when VAT registered
    if (d.vatGroup !== 'Not registered') {
      const r = this.trnRule(d.country);
      const v = d.trn.replace(/\s/g, '');
      if (!v) e['trn'] = 'Tax registration number is required when the company is registered for VAT.';
      else if (!r.test(v)) e['trn'] = r.message;
    }
    // Optional sections: only check what has been entered
    d.addresses.forEach((a, i) => { if (!a.street.trim()) e[`addr${i}`] = 'Enter the street address or remove this row.'; });
    d.contacts.forEach((c, i) => {
      if (!c.value.trim()) e[`contact${i}`] = 'Enter the contact detail or remove this row.';
      else if (c.type === 'Email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.value)) e[`contact${i}`] = 'This email address isn’t valid.';
    });
    d.bankAccounts.forEach((b, i) => {
      if (!b.bank.trim()) e[`bank${i}`] = 'Enter the bank name or remove this row.';
      else if (!b.iban.trim() && !b.accountNumber.trim()) e[`bank${i}`] = 'Enter an account number or IBAN.';
      else if (b.iban && b.iban.replace(/\s/g, '').length < 15) e[`bank${i}`] = 'This IBAN looks too short.';
      else if (b.swift && ![8, 11].includes(b.swift.length)) e[`bank${i}`] = 'SWIFT codes have 8 or 11 characters.';
    });
    const seen = new Set<string>();
    d.numberSequences.forEach((s, i) => {
      if (!s.format.includes('#')) e[`seq${i}`] = 'Include # for the running number, for example SO-AE03-######.';
      else if (seen.has(s.document)) e[`seq${i}`] = `${s.document} already has a sequence.`;
      seen.add(s.document);
    });
    return e;
  });
  protected err = (k: string) => (this.submitted() ? this.errors()[k] ?? '' : '');
  protected sectionErrors = computed(() => {
    const out = new Set<SectionId>();
    if (!this.submitted()) return out;
    for (const k of Object.keys(this.errors())) out.add(ERROR_SECTION[k.replace(/\d+$/, '')] ?? 'general');
    return out;
  });

  /** Setup progress: what each section needs to count as done. */
  protected checklist = computed(() => {
    this.tick();
    const d = this.draft();
    if (!d) return [];
    const done: Record<SectionId, boolean> = {
      general: !!(d.id && d.name.trim() && d.companyType && d.country),
      address: d.addresses.some((a) => a.purpose === 'Legal' && a.street.trim()),
      contacts: d.contacts.some((c) => c.value.trim()),
      registration: !!(d.tradeLicense.trim() && d.licenseExpiry),
      tax: d.vatGroup === 'Not registered' ? true : this.trnRule(d.country).test(d.trn.replace(/\s/g, '')),
      bank: d.bankAccounts.some((b) => b.bank.trim() && (b.iban || b.accountNumber)),
      trade: !!(d.customsCode.trim() || d.portOfEntry.trim()),
      sequences: d.numberSequences.length > 0,
      branding: !!(d.branding.logo || d.branding.banner || d.branding.footer.trim()),
    };
    return SECTIONS.map((s) => ({ ...s, done: done[s.id] }));
  });
  protected progress = computed(() => { const c = this.checklist(); return { done: c.filter((x) => x.done).length, total: c.length }; });

  constructor() {
    this.data.load(MOD, PAGE).then((r) => { this.rows.set(r); this.loading.set(false); });
    effect(() => {
      const id = this.selectedId();
      const rows = this.rows();
      if (!id || !rows.length) return;
      untracked(() => this.select(id, rows.find((r) => r['id'] === id)));
    });
  }

  private select(id: string, row?: Row) {
    const d = this.companies.get(id, row);
    this.draft.set(d ?? null);
    this.original.set(d ? JSON.stringify(d) : '');
    this.editing.set(false); this.isNew.set(false); this.submitted.set(false); this.pending.set(null);
    if (d) {
      this.titleSvc.setTitle(`${d.name} | SIS Infinity`);
      const dest = destinationFor(['m', MOD, PAGE, id], d.name);
      if (dest) this.wb.visit(dest);
    }
  }

  /* ---------------- list pane ---------------- */
  choose(id: string) {
    if (this.dirty()) { this.pending.set(id); return; }
    this.router.navigate(['/m', MOD, PAGE, id]);
  }
  listKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = this.filtered(); const i = list.findIndex((r) => r['id'] === this.selectedId());
    const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) { this.choose(String(next['id'])); setTimeout(() => document.getElementById(`co-${next['id']}`)?.focus()); }
  }

  /* ---------------- actions ---------------- */
  edit() { if (!this.canChange()) return; this.editing.set(true); this.open.set(new Set(SECTIONS.map((s) => s.id))); }

  create() {
    if (!this.canChange()) return;
    if (this.dirty()) { this.toast.show('Save or discard your changes first.', 'info'); return; }
    this.draft.set(this.companies.blank());
    this.original.set(JSON.stringify(this.draft()));
    this.isNew.set(true); this.editing.set(true); this.submitted.set(false);
    // Only the required section opens; everything else can wait until after creation.
    this.open.set(new Set(['general']));
    setTimeout(() => document.querySelector<HTMLInputElement>('.co-detail input')?.focus());
  }

  discard() {
    const p = this.pending();
    if (this.isNew()) { this.isNew.set(false); this.select(this.selectedId(), this.rows().find((r) => r['id'] === this.selectedId())); }
    else { this.draft.set(JSON.parse(this.original()) as CompanyDetail); this.editing.set(false); this.submitted.set(false); }
    this.pending.set(null);
    if (p) this.router.navigate(['/m', MOD, PAGE, p]);
  }

  save() {
    const d = this.draft();
    if (!d) return;
    this.submitted.set(true);
    const errs = Object.keys(this.errors());
    if (errs.length) {
      this.open.update((s) => { const n = new Set(s); this.sectionErrors().forEach((x) => n.add(x)); return n; });
      setTimeout(() => {
        const el = document.querySelector<HTMLElement>('.co-detail .field.invalid input, .co-detail .field.invalid select, .co-detail tr.invalid input');
        el?.focus(); el?.scrollIntoView({ block: 'center' });
      });
      this.toast.show(errs.length === 1 ? this.errors()[errs[0]] : `Fix ${errs.length} highlighted fields before saving.`, 'danger');
      return;
    }
    if (!d.searchName.trim()) d.searchName = d.name.split(' ').slice(0, 2).join(' ');
    if (!d.branding.documentName.trim()) d.branding.documentName = d.name;
    this.saving.set(true);
    const wasNew = this.isNew();
    this.companies.save(d).then(() => this.data.load(MOD, PAGE)).then((rows) => {
      this.rows.set(rows); this.saving.set(false);
      this.original.set(JSON.stringify(d)); this.editing.set(false); this.isNew.set(false); this.submitted.set(false);
      this.toast.show(wasNew ? `Created company ${d.id}. Add the remaining details whenever you're ready.` : `Saved company ${d.id}.`);
      const p = this.pending(); this.pending.set(null);
      if (p) this.router.navigate(['/m', MOD, PAGE, p]);
      else if (wasNew) this.router.navigate(['/m', MOD, PAGE, d.id]);
    });
  }

  remove() {
    const d = this.draft();
    if (!d || this.isNew() || !this.canChange()) return;
    if (this.session.user().legalEntity.includes(`(${d.id})`)) {
      this.toast.show(`You can't delete ${d.id} while you're signed in to it.`, 'danger');
      return;
    }
    const snapshot = structuredClone(d);
    this.companies.remove(d.id).then(() => this.data.load(MOD, PAGE)).then((rows) => {
      this.rows.set(rows);
      this.toast.show(`Deleted company ${d.id}.`, 'success', {
        label: 'Undo',
        run: () => this.companies.restore(snapshot).then(() => this.data.load(MOD, PAGE)).then((r) => { this.rows.set(r); this.router.navigate(['/m', MOD, PAGE, snapshot.id]); }),
      });
      this.router.navigate(['/m', MOD, PAGE]);
    });
  }

  /* ---------------- general fields ---------------- */
  setCode(v: string) {
    const d = this.draft()!;
    d.id = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    this.changed();
  }
  /** On a new company, picking a country fills in its currency, time zone, language and tax authority. */
  setCountry(v: string) {
    const d = this.draft()!;
    d.country = v;
    const def = COUNTRY_DEFAULTS[v];
    if (def && this.isNew()) Object.assign(d, { currency: def.currency, timeZone: def.timeZone, language: def.language, taxAuthority: def.taxAuthority, taxPeriod: def.taxPeriod });
    else if (def) d.taxAuthority = def.taxAuthority;
    this.changed();
  }

  /* ---------------- sections ---------------- */
  isOpen(id: SectionId) { return this.open().has(id); }
  toggle(id: SectionId) { const n = new Set(this.open()); n.has(id) ? n.delete(id) : n.add(id); this.open.set(n); }
  toggleAll() { this.open.set(this.allOpen() ? new Set() : new Set(SECTIONS.map((s) => s.id))); }
  goTo(id: SectionId) {
    this.open.update((s) => new Set(s).add(id));
    setTimeout(() => document.getElementById(`fts-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  summary(id: SectionId): string[] {
    this.tick();
    const d = this.draft();
    if (!d) return [];
    const legal = d.addresses.find((a) => a.purpose === 'Legal') ?? d.addresses.find((a) => a.primary);
    const phone = d.contacts.find((c) => c.type === 'Phone' && c.primary) ?? d.contacts.find((c) => c.type === 'Phone');
    const email = d.contacts.find((c) => c.type === 'Email' && c.primary) ?? d.contacts.find((c) => c.type === 'Email');
    const bank = d.bankAccounts.find((b) => b.primary) ?? d.bankAccounts[0];
    switch (id) {
      case 'general': return [d.companyType, d.country, d.currency].filter(Boolean);
      case 'address': return legal ? [`${legal.street}, ${legal.city}`] : ['Not added yet'];
      case 'contacts': return [phone?.value, email?.value].filter((x): x is string => !!x).concat(d.contacts.length ? [] : ['Not added yet']);
      case 'registration': return d.tradeLicense ? [`License ${d.tradeLicense}`, d.licenseExpiry ? `Expires ${fmtDate(d.licenseExpiry)}` : ''].filter(Boolean) : ['Not added yet'];
      case 'tax': return d.vatGroup === 'Not registered' ? ['Not VAT registered'] : [d.trn ? `TRN ${d.trn}` : 'TRN missing', d.taxPeriod];
      case 'bank': return bank ? [`${bank.bank} …${(bank.iban || bank.accountNumber).replace(/\s/g, '').slice(-4)}`, `${d.bankAccounts.length} account${d.bankAccounts.length === 1 ? '' : 's'}`] : ['Not added yet'];
      case 'trade': return [d.customsCode ? `Customs ${d.customsCode}` : '', d.portOfEntry].filter(Boolean).concat(d.customsCode || d.portOfEntry ? [] : ['Not set']);
      case 'sequences': return d.numberSequences.length ? [`${d.numberSequences.length} sequences`, d.numberSequences[0].format] : ['Using defaults when created'];
      case 'branding': return [d.branding.logo ? 'Logo added' : 'No logo', d.branding.banner ? 'Banner added' : 'No banner', d.branding.documentName].filter(Boolean);
    }
  }

  /* ---------------- tables ---------------- */
  addAddress() {
    const d = this.draft()!;
    d.addresses.push({ id: `A${Date.now()}`, name: d.addresses.length ? '' : 'Registered office', street: '', city: '', country: d.country, purpose: d.addresses.some((a) => a.purpose === 'Legal') ? 'Business' : 'Legal', primary: d.addresses.length === 0 });
    this.changed();
  }
  addContact() {
    const d = this.draft()!;
    d.contacts.push({ id: `C${Date.now()}`, description: '', type: 'Phone', value: '', primary: !d.contacts.some((c) => c.type === 'Phone') });
    this.changed();
  }
  addBank() {
    const d = this.draft()!;
    d.bankAccounts.push({ id: `B${Date.now()}`, bank: '', accountName: d.bankAccounts.length ? '' : 'Operating', accountNumber: '', iban: '', swift: '', currency: d.currency, primary: d.bankAccounts.length === 0 });
    this.changed();
  }
  addSequence() {
    const d = this.draft()!;
    const used = new Set(d.numberSequences.map((s) => s.document));
    const doc = SEQUENCE_DOCUMENTS.find((x) => !used.has(x)) ?? SEQUENCE_DOCUMENTS[0];
    d.numberSequences.push({ id: `N${Date.now()}`, document: doc, format: '', next: '000001' });
    this.changed();
  }
  setSeqNext(q: { next: string }, v: string) { q.next = v.replace(/\D/g, '').slice(0, 10); this.changed(); }
  /** Preview of the next document number, e.g. SO-AE01-001042. */
  seqExample(q: { format: string; next: string }): string {
    return q.format.replace(/#+/, (m) => q.next.padStart(m.length, '0').slice(-m.length));
  }
  useStandardSequences() { const d = this.draft()!; d.numberSequences = standardSequences(d.id); this.changed(); }
  removeAt<T>(list: T[], i: number) { list.splice(i, 1); this.changed(); }
  setPrimaryAddress(i: number) { this.draft()!.addresses.forEach((a, j) => (a.primary = i === j)); this.changed(); }
  setPrimaryContact(i: number) {
    const list = this.draft()!.contacts; const type = list[i].type;
    list.forEach((c, j) => { if (c.type === type) c.primary = i === j; });
    this.changed();
  }
  setPrimaryBank(i: number) { this.draft()!.bankAccounts.forEach((b, j) => (b.primary = i === j)); this.changed(); }

  /* ---------------- branding ---------------- */
  /** Which image box a file is being dragged over, for the drop highlight. */
  protected dropTarget = signal<BrandImage | null>(null);

  pickImage(kind: BrandImage, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.readImage(kind, file);
  }
  dropImage(kind: BrandImage, e: DragEvent) {
    e.preventDefault();
    this.dropTarget.set(null);
    const file = e.dataTransfer?.files?.[0];
    if (file && this.editing()) this.readImage(kind, file);
  }
  dragOver(kind: BrandImage, e: DragEvent) {
    if (!this.editing()) return;
    e.preventDefault();
    this.dropTarget.set(kind);
  }
  clearImage(kind: BrandImage) { this.draft()!.branding[kind] = ''; this.changed(); }

  private readImage(kind: BrandImage, file: File) {
    const rule = IMAGE_RULES[kind];
    if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type)) { this.toast.show('Choose a PNG, JPG, SVG or WebP image.', 'danger'); return; }
    if (file.size > rule.maxBytes) { this.toast.show(`The ${rule.label} must be ${rule.maxText} or smaller.`, 'danger'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const d = this.draft();
      if (!d) return;
      d.branding[kind] = String(reader.result);
      this.changed();
      this.toast.show(`${kind === 'logo' ? 'Logo' : 'Banner'} added. Save to keep it.`, 'success');
    };
    reader.onerror = () => this.toast.show(`The ${rule.label} couldn't be read. Try another file.`, 'danger');
    reader.readAsDataURL(file);
  }

  changed() { this.tick.update((t) => t + 1); this.draft.set({ ...this.draft()! }); }

  onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && this.editing()) { e.preventDefault(); this.save(); }
    else if (e.key === 'F2' && !this.editing() && this.draft() && this.canChange()) { e.preventDefault(); this.edit(); }
  }
}
